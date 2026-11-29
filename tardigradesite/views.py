"""Vues du site : la page unique, les pages secondaires et l'API modulaire des protéines."""

import json
from pathlib import Path
import requests

from django.conf import settings
from django.db.models import Q
from django.http import Http404, HttpResponse, JsonResponse
from django.views.decorators.csrf import csrf_exempt
from django.views.decorators.http import require_GET, require_http_methods

from .models import Protein
from .settings import STATIC_DIR

MAX_RESULTS = 50
PAGES = ('explore_proteins', 'protein_details', 'stress')
JSON_DATA_PATH = Path(settings.BASE_DIR) / 'data' / 'proteins_data.json'


# --- FONCTIONS UTILITAIRES (SYNCHRONISATION JSON & UNIPROT) ---

def enrich_from_uniprot(item):
    """Récupère la séquence, la longueur et la masse exacte depuis UniProt si un ID est fourni."""
    uid = (item.get('uniprot_id') or '').strip()
    if uid and not item.get('sequence'):
        try:
            res = requests.get(f'https://rest.uniprot.org/uniprotkb/{uid}.json', timeout=5)
            if res.status_code == 200:
                up = res.json()
                seq_info = up.get('sequence', {})
                item['sequence'] = seq_info.get('value', '')
                if seq_info.get('length'):
                    item['length_aa'] = seq_info['length']
                if seq_info.get('molWeight'):
                    item['molecular_weight_kda'] = round(seq_info['molWeight'] / 1000, 2)
                if not item.get('full_name'):
                    rec_name = (
                        up.get('proteinDescription', {})
                        .get('recommendedName', {})
                        .get('fullName', {})
                        .get('value')
                    )
                    if rec_name:
                        item['full_name'] = rec_name
        except requests.RequestException:
            pass
    return item



def sync_db_to_json():
    """Sauvegarde les protéines de SQLite dans le fichier JSON."""

    proteins_list = [
        p.to_dict()
        for p in Protein.objects.all().order_by('id')
    ]

    JSON_DATA_PATH.parent.mkdir(parents=True, exist_ok=True)

    with open(JSON_DATA_PATH, 'w', encoding='utf-8') as f:
        json.dump(proteins_list, f, indent=2, ensure_ascii=False)




def ensure_seeded():
    """Importe les protéines du JSON si SQLite est vide."""

    if Protein.objects.count() == 0 and JSON_DATA_PATH.exists():

        with open(JSON_DATA_PATH, 'r', encoding='utf-8') as f:
            items = json.load(f)

        for item in items:
            item = enrich_from_uniprot(item)

            Protein.objects.get_or_create(
                name=item['name'],
                defaults={
                    'uniprot_id': item.get('uniprot_id', ''),
                    'description': item.get('description', ''),
                    'molecular_weight_kda': item.get('molecular_weight_kda'),
                }
            )



# --- VUES DES PAGES HTML (INCHANGÉES) ---

@require_GET
def index(request):
    """Renvoie static/index.html tel quel."""
    html = (STATIC_DIR / 'index.html').read_text(encoding='utf-8')
    return HttpResponse(html, content_type='text/html; charset=utf-8')


@require_GET
def page(request, name):
    """Sert static/pages/<name>.html."""
    if name not in PAGES:
        raise Http404('Unknown page')

    html = (STATIC_DIR / 'pages' / f'{name}.html').read_text(encoding='utf-8')
    return HttpResponse(html, content_type='text/html; charset=utf-8')


# --- API MODULAIRE DES PROTÉINES ---

@require_GET
def proteins(request):
    """GET /api/proteins/?q=<terme>&id=<n>"""

    ensure_seeded()

    query = (request.GET.get('q') or '').strip()
    protein_id = (request.GET.get('id') or '').strip()

    queryset = Protein.objects.all().order_by('name')

    if protein_id:
        if not protein_id.isdigit():
            return JsonResponse(
                {'error': 'id must be a positive integer'},
                status=400
            )

        queryset = queryset.filter(pk=int(protein_id))

    if query:
        queryset = queryset.filter(
            Q(name__icontains=query)
            | Q(uniprot_id__icontains=query)
            | Q(description__icontains=query)
        )

    results = [
        protein.to_dict()
        for protein in queryset[:MAX_RESULTS]
    ]

    return JsonResponse({
        'query': query,
        'count': len(results),
        'results': results
    })


@csrf_exempt
@require_http_methods(['POST'])
def add_protein(request):
    """POST /api/proteins/add/ -> Ajoute ou met à jour une protéine et synchronise le JSON."""
    try:
        data = json.loads(request.body.decode('utf-8'))
    except json.JSONDecodeError:
        return JsonResponse({'error': 'Invalid JSON payload'}, status=400)

    name = (data.get('name') or '').strip()
    if not name:
        return JsonResponse({'error': "Le champ 'name' est obligatoire"}, status=400)

    data = enrich_from_uniprot(data)

    protein, created = Protein.objects.update_or_create(
        name=name,
        defaults={
            'full_name': data.get('full_name', name),
            'family': data.get('family', 'Autre'),
            'uniprot_id': (data.get('uniprot_id') or '').strip(),
            'pdb_id': (data.get('pdb_id') or '').strip().upper(),
            'length_aa': int(data.get('length_aa') or 0),
            'molecular_weight_kda': float(data.get('molecular_weight_kda') or 0.0),
            'structure_type': data.get('structure_type', 'Prediction'),
            'disorder_level': data.get('disorder_level', 'Moyen'),
            'localization': data.get('localization', 'Cytosol'),
            'log2_fc': float(data.get('log2_fc') or 0.0),
            'adj_p_value': float(data.get('adj_p_value') or 1.0),
            'status': data.get('status', 'Non-significatif'),
            'active_conditions': data.get('active_conditions', []),
            'sequence': data.get('sequence', ''),
            'description': data.get('description', ''),
        },
    )

    sync_db_to_json()
    return JsonResponse(
        {'status': 'created' if created else 'updated', 'protein': protein.to_dict()},
        status=201 if created else 200,
    )


@csrf_exempt
@require_http_methods(['DELETE', 'POST'])
def delete_protein(request, protein_id):
    """DELETE /api/proteins/<id>/delete/ -> Supprime une protéine et synchronise le JSON."""
    try:
        protein = Protein.objects.get(pk=protein_id)
    except Protein.DoesNotExist:
        return JsonResponse({'error': 'Protein not found'}, status=404)

    protein.delete()
    sync_db_to_json()
    return JsonResponse({'status': 'deleted', 'id': protein_id})


# --- PROXY RCSB PDB ---

@require_GET
def get_rcsb_cif(request):
    """Récupère un fichier CIF depuis le serveur RCSB."""
    protein_id = (request.GET.get('id') or '').strip().upper()
    if len(protein_id) != 4 or not protein_id.isalnum():
        return JsonResponse({'error': 'Invalid PDB ID (must be 4 alphanumeric characters)'}, status=400)

    url = f'https://files.rcsb.org/view/{protein_id}.cif'
    try:
        response = requests.get(url, timeout=10)
        response.raise_for_status()
    except requests.RequestException:
        return JsonResponse({'error': 'Unable to retrieve CIF file from RCSB'}, status=502)

    return HttpResponse(response.text, content_type='text/plain; charset=utf-8')