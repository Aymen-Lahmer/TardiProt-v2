"""Vues du site : la page unique, les pages secondaires et l'API des protéines."""

import ipaddress
import json
import math
import os
import re
import tempfile
import unicodedata
from functools import wraps
from threading import Lock

import requests
from django.http import Http404, HttpResponse, JsonResponse
from django.views.decorators.csrf import ensure_csrf_cookie
from django.views.decorators.http import require_GET, require_http_methods

from .settings import STATIC_DIR

# Nombre maximum de protéines renvoyées, pour garder la réponse légère.
MAX_RESULTS = 50

# Champs interrogés par `q`, selon le sélecteur de /explore_proteins/.
SEARCH_FIELDS = {
    'name': ('name', 'full_name', 'family'),
    'uniprot': ('uniprot_id',),
    'pdb': ('pdb_id',),
    'description': ('description',),
}
DEFAULT_SEARCH_FIELDS = ('name', 'uniprot_id', 'description')

# Cases à cocher de /explore_proteins/ -> valeurs stockées dans le JSON.
DISORDER_VALUES = {'high': 'eleve', 'medium': 'moyen', 'low': 'faible'}

PROTEINS_FILE = STATIC_DIR / 'data' / 'proteins_data.json'
FAMILY_FILE = STATIC_DIR / 'data' / 'family_protein.json'
PROTEINS_LOCK = Lock()
FAMILY_LOCK = Lock()

# Pages secondaires ouvertes par le menu de gauche, servies telles quelles.
# Chacune a son propre HTML et son propre JS dans static/ :
#   explore_proteins -> static/pages/explore_proteins.html + static/js/explore_proteins.js
#   protein_details  -> static/pages/protein_details.html  + static/js/protein_details.js
#   stress           -> static/pages/stress.html
PAGES = ('explore_proteins', 'protein_details', 'stress', 'modif_base', 'modif_family')

PDB_ID = re.compile(r'[A-Z0-9]{4}')
UNIPROT_ID = re.compile(r'[A-Z0-9]{6,10}')

# Champs texte d'une protéine et longueur maximale (None = illimité).
PROTEIN_TEXT_LIMITS = {
    'name': 120, 'full_name': 240, 'family': 120, 'uniprot_id': 20,
    'pdb_id': 20, 'structure_type': 60, 'disorder_level': 60,
    'localization': 120, 'status': 60, 'sequence': None, 'description': None,
}
PROTEIN_NUMBER_FIELDS = ('length_aa', 'molecular_weight_kda', 'log2_fc', 'adj_p_value')
# Ordre des champs dans proteins_data.json.
PROTEIN_FIELDS = (
    'name', 'full_name', 'family', 'uniprot_id', 'pdb_id', 'length_aa',
    'molecular_weight_kda', 'structure_type', 'disorder_level', 'localization',
    'log2_fc', 'adj_p_value', 'status', 'active_conditions', 'sequence', 'description',
)


# ---------------------------------------------------------------------------
# Utilitaires
# ---------------------------------------------------------------------------

def serve_html(path):
    return HttpResponse(path.read_text(encoding='utf-8'), content_type='text/html; charset=utf-8')


def read_json(path):
    with path.open(encoding='utf-8') as file:
        return json.load(file)


def write_json(path, data):
    # Écriture atomique dans le même dossier : ne jamais laisser un JSON partiel.
    temp_name = None
    try:
        with tempfile.NamedTemporaryFile('w', encoding='utf-8', dir=path.parent, delete=False) as file:
            temp_name = file.name
            json.dump(data, file, ensure_ascii=False, indent=2, allow_nan=False)
            file.write('\n')
        os.replace(temp_name, path)
    finally:
        if temp_name and os.path.exists(temp_name):
            os.unlink(temp_name)


def is_local_request(request):
    try:
        return ipaddress.ip_address(request.META.get('REMOTE_ADDR', '')).is_loopback
    except ValueError:
        return False


def local_only(view):
    """Refuse la requête si elle ne vient pas de la machine locale."""
    @wraps(view)
    def wrapper(request, *args, **kwargs):
        if not is_local_request(request):
            return JsonResponse({'error': 'Editing is only available from this machine'}, status=403)
        return view(request, *args, **kwargs)
    return wrapper


def json_body(request):
    data = json.loads(request.body)
    if not isinstance(data, dict):
        raise ValueError('Expected a JSON object')
    return data


def clean_text(data, field, maximum=None, required=False):
    value = data.get(field, '')
    if value is None:
        value = ''
    if not isinstance(value, str):
        raise ValueError(f'{field} must be text')
    value = value.strip()
    if required and not value:
        raise ValueError(f'{field} is required')
    if maximum and len(value) > maximum:
        raise ValueError(f'{field} is too long')
    return value


def clean_text_list(data, field):
    values = data.get(field) or []
    if not isinstance(values, list) or any(not isinstance(item, str) for item in values):
        raise ValueError(f'{field} must be a list of text values')
    return [item.strip() for item in values if item.strip()]


def parse_number(value, field):
    """Renvoie un float fini, ou None si la valeur est vide."""
    if value is None or value == '':
        return None
    if isinstance(value, bool):
        raise ValueError(f'{field} must be a valid number')
    try:
        number = float(value)
    except (TypeError, ValueError):
        raise ValueError(f'{field} must be a valid number') from None
    if not math.isfinite(number):
        raise ValueError(f'{field} must be a valid number')
    return number


def normalize(value):
    """Minuscules sans accents, pour comparer les filtres aux valeurs du JSON."""
    text = unicodedata.normalize('NFKD', str(value or ''))
    return ''.join(char for char in text if not unicodedata.combining(char)).casefold().strip()


def label(name, organism):
    """'Nom (Organisme)' quand les deux existent."""
    return f'{name} ({organism})' if name and organism else name or organism


# ---------------------------------------------------------------------------
# Pages
# ---------------------------------------------------------------------------

@require_GET
def index(request):
    """Renvoie static/index.html tel quel (pas de moteur de template)."""
    return serve_html(STATIC_DIR / 'index.html')


@require_GET
@ensure_csrf_cookie
def page(request, name):
    """Sert static/pages/<name>.html."""
    if name not in PAGES:
        raise Http404('Unknown page')
    return serve_html(STATIC_DIR / 'pages' / f'{name}.html')


# ---------------------------------------------------------------------------
# Import depuis UniProt / PDB
# ---------------------------------------------------------------------------

def parse_uniprot(record, identifier):
    description = record.get('proteinDescription') or {}
    recommended = description.get('recommendedName') or {}
    submitted = description.get('submittedName') or []
    submitted_name = submitted[0] if submitted else {}
    full_name = (recommended.get('fullName') or submitted_name.get('fullName') or {}).get('value', '')
    genes = record.get('genes') or []
    gene_name = (genes[0].get('geneName') or {}).get('value', '') if genes else ''
    organism = (record.get('organism') or {}).get('scientificName', '')
    sequence_data = record.get('sequence') or {}
    function = next((c for c in record.get('comments') or [] if c.get('commentType') == 'FUNCTION'), {})
    function_text = ' '.join(text.get('value', '') for text in function.get('texts', []))
    pdb_refs = [x.get('id', '') for x in record.get('uniProtKBCrossReferences', [])
                if x.get('database') == 'PDB']
    weight = sequence_data.get('molWeight')
    return {
        'name': gene_name or full_name or record.get('primaryAccession', identifier),
        'full_name': label(full_name, organism),
        'uniprot_id': record.get('primaryAccession', identifier),
        'pdb_id': pdb_refs[0] if pdb_refs else '',
        'length_aa': sequence_data.get('length'),
        'molecular_weight_kda': round(weight / 1000, 3) if weight else None,
        'sequence': sequence_data.get('value', ''),
        'description': function_text,
    }


def parse_pdb(record, identifier):
    result = {'name': f'PDB {identifier}', 'pdb_id': identifier, 'structure_type': 'Experimental'}
    entity_ids = (record.get('rcsb_entry_container_identifiers') or {}).get('polymer_entity_ids') or []
    if not entity_ids:
        return result

    # Seule la première entité est décrite (un complexe ne l'est donc que partiellement).
    response = requests.get(
        f'https://data.rcsb.org/rest/v1/core/polymer_entity/{identifier}/{entity_ids[0]}',
        timeout=12,
    )
    response.raise_for_status()
    entity = response.json()
    details = entity.get('rcsb_polymer_entity') or {}
    organisms = entity.get('rcsb_entity_source_organism') or []
    organism = organisms[0].get('ncbi_scientific_name', '') if organisms else ''
    references = (entity.get('rcsb_polymer_entity_container_identifiers') or {}).get(
        'reference_sequence_identifiers', []
    )
    uniprot = next((ref.get('database_accession', '') for ref in references
                    if ref.get('database_name') == 'UniProt'), '')
    full_name = details.get('pdbx_description', '')
    sequence = (entity.get('entity_poly') or {}).get('pdbx_seq_one_letter_code_can', '')
    sequence = sequence.replace('\n', '').replace(' ', '')
    weight = details.get('formula_weight')
    result.update({
        'name': full_name or f'PDB {identifier}',
        'full_name': label(full_name, organism),
        'uniprot_id': uniprot,
        'length_aa': len(sequence) if sequence else None,
        'molecular_weight_kda': round(float(weight) / 1000, 3) if weight else None,
        'sequence': sequence,
    })
    return result


IMPORT_SOURCES = {
    'uniprot': (UNIPROT_ID, 'https://rest.uniprot.org/uniprotkb/{}.json', parse_uniprot),
    'pdb': (PDB_ID, 'https://data.rcsb.org/rest/v1/core/entry/{}', parse_pdb),
}


@require_GET
def import_protein_data(request):
    """Récupère les champs connus d'une protéine depuis UniProt ou le PDB."""
    source = request.GET.get('source', '')
    identifier = (request.GET.get('id') or '').strip().upper()
    pattern, url_template, parser = IMPORT_SOURCES.get(source, (None, None, None))
    if not pattern or not pattern.fullmatch(identifier):
        return JsonResponse({'error': 'Enter a valid UniProt or PDB identifier'}, status=400)

    try:
        response = requests.get(url_template.format(identifier), timeout=12)
        response.raise_for_status()
        return JsonResponse({'results': parser(response.json(), identifier)})
    except (requests.RequestException, ValueError, KeyError, IndexError, TypeError) as error:
        if isinstance(error, requests.HTTPError) and error.response is not None \
                and error.response.status_code == 404:
            return JsonResponse({'error': f'{source.upper()} record not found'}, status=404)
        return JsonResponse({'error': f'Could not retrieve data from {source.upper()}'}, status=502)


# ---------------------------------------------------------------------------
# Protéines
# ---------------------------------------------------------------------------

def api_record(protein):
    # Le fichier utilise le nom comme identifiant unique ; ne pas modifier son schéma.
    return {**protein, 'id': protein['name'], 'pdb_code': protein.get('pdb_id', ''),
            'length': protein.get('length_aa'), 'disorder': protein.get('disorder_level', '')}


def structure_key(protein):
    """'experimental', 'prediction' ou 'none' (valeur « Aucune » incluse)."""
    value = normalize(protein.get('structure_type'))
    return 'none' if value in ('', 'aucune', 'none') else value


def length_in_range(protein, minimum, maximum):
    try:
        number = float(protein.get('length_aa'))
    except (TypeError, ValueError):
        return False
    if not math.isfinite(number):
        return False
    return (minimum is None or number >= minimum) and (maximum is None or number <= maximum)


def search_proteins(request):
    query = (request.GET.get('q') or '').strip()
    protein_id = (request.GET.get('id') or '').strip()
    search_fields = SEARCH_FIELDS.get(
        (request.GET.get('field') or '').strip().lower(), DEFAULT_SEARCH_FIELDS
    )
    families = {normalize(v) for v in request.GET.getlist('family') if v.strip()}
    structures = {normalize(v) for v in request.GET.getlist('structure') if v.strip()}
    disorders = {DISORDER_VALUES.get(normalize(v), normalize(v))
                 for v in request.GET.getlist('disorder') if v.strip()}
    try:
        length_min = parse_number(request.GET.get('length_min'), 'length_min')
        length_max = parse_number(request.GET.get('length_max'), 'length_max')
    except ValueError as error:
        return JsonResponse({'error': str(error)}, status=400)

    results = read_json(PROTEINS_FILE)
    if protein_id:
        results = [p for p in results if p['name'] == protein_id]
    if query:
        term = query.casefold()
        results = [p for p in results
                   if any(term in str(p.get(field, '')).casefold() for field in search_fields)]
    if families:
        results = [p for p in results if normalize(p.get('family')) in families]
    if structures:
        results = [p for p in results if structure_key(p) in structures]
    if disorders:
        results = [p for p in results if normalize(p.get('disorder_level')) in disorders]
    if length_min is not None or length_max is not None:
        results = [p for p in results if length_in_range(p, length_min, length_max)]
    results = [api_record(p) for p in sorted(results, key=lambda p: p['name'].casefold())[:MAX_RESULTS]]
    return JsonResponse({'query': query, 'count': len(results), 'results': results})


def protein_payload(data):
    """Valide une protéine envoyée par /modif_base/ et la remet dans l'ordre du fichier."""
    fields = {field: clean_text(data, field, maximum, required=(field == 'name'))
              for field, maximum in PROTEIN_TEXT_LIMITS.items()}

    for field in PROTEIN_NUMBER_FIELDS:
        number = parse_number(data.get(field), field)
        if number is not None:
            if field in ('length_aa', 'molecular_weight_kda') and number < 0:
                raise ValueError(f'{field} must be non-negative')
            if field == 'length_aa':
                if not number.is_integer():
                    raise ValueError('length_aa must be a whole number')
                number = int(number)
            if field == 'adj_p_value' and not 0 <= number <= 1:
                raise ValueError('adj_p_value must be between 0 and 1')
        fields[field] = number

    fields['active_conditions'] = clean_text_list(data, 'active_conditions')
    return {field: fields[field] for field in PROTEIN_FIELDS}


@local_only
def add_protein(request):
    try:
        protein = protein_payload(json_body(request))
    except (ValueError, TypeError) as error:
        return JsonResponse({'error': str(error)}, status=400)

    with PROTEINS_LOCK:
        records = read_json(PROTEINS_FILE)
        if any(p['name'].casefold() == protein['name'].casefold() for p in records):
            return JsonResponse({'error': 'A protein with this name already exists'}, status=409)
        records.append(protein)
        write_json(PROTEINS_FILE, records)
    return JsonResponse(api_record(protein), status=201)


@require_http_methods(['GET', 'POST'])
def proteins(request):
    """Recherche dans le JSON ou ajout d'une protéine."""
    if request.method == 'GET':
        return search_proteins(request)
    return add_protein(request)


@require_http_methods(['DELETE'])
@local_only
def delete_protein(request):
    """Supprime une protéine identifiée par son nom."""
    name = request.GET.get('name', '')
    with PROTEINS_LOCK:
        records = read_json(PROTEINS_FILE)
        remaining = [p for p in records if p['name'] != name]
        if len(remaining) == len(records):
            return JsonResponse({'error': 'Protein not found'}, status=404)
        write_json(PROTEINS_FILE, remaining)
    return JsonResponse({'deleted': name})


# ---------------------------------------------------------------------------
# Familles
# ---------------------------------------------------------------------------

def family_info(entry):
    """Le fichier mélange deux formes : `{'protein_family': {...}}` et la famille à plat."""
    return entry.get('protein_family') or entry


def family_acronym(entry):
    return family_info(entry).get('acronym', '').casefold()


def family_objects(data, field, keys):
    """Liste de petits objets texte, par exemple les caractéristiques ou les applications."""
    values = data.get(field) or []
    if not isinstance(values, list):
        raise ValueError(f'{field} must be a list')
    entries = []
    for value in values:
        if not isinstance(value, dict):
            raise ValueError(f'{field} must be a list of objects')
        entry = {key: clean_text(value, key, 1000) for key in keys}
        if any(entry.values()):
            entries.append(entry)
    return entries


def family_payload(data):
    """Valide une famille envoyée par /modif_family/ et la remet dans l'ordre du fichier."""
    mechanism = data.get('mechanism') or {}
    if not isinstance(mechanism, dict):
        raise ValueError('mechanism must be an object')
    return {
        'acronym': clean_text(data, 'acronym', 40, required=True),
        'full_name': clean_text(data, 'full_name', 240),
        'source_organism': clean_text(data, 'source_organism', 240),
        'studied_species': clean_text_list(data, 'studied_species'),
        'main_function': clean_text(data, 'main_function', 2000),
        'characteristics': family_objects(data, 'characteristics', ('property', 'description')),
        'mechanism': {
            'process': clean_text(mechanism, 'process', 2000),
            'example_proteins': clean_text_list(mechanism, 'example_proteins'),
            'protection_mode': clean_text(mechanism, 'protection_mode', 2000),
            'reversibility': clean_text(mechanism, 'reversibility', 2000),
        },
        'applications': family_objects(data, 'applications', ('field', 'goal')),
    }


@local_only
def add_family(request):
    try:
        entry = family_payload(json_body(request))
    except (ValueError, TypeError) as error:
        return JsonResponse({'error': str(error)}, status=400)

    with FAMILY_LOCK:
        records = read_json(FAMILY_FILE)
        if any(family_acronym(record) == entry['acronym'].casefold() for record in records):
            return JsonResponse({'error': 'A family with this acronym already exists'}, status=409)
        records.append(entry)
        write_json(FAMILY_FILE, records)
    return JsonResponse(entry, status=201)


@require_http_methods(['GET', 'POST'])
def family(request):
    """Renvoie les familles de protéines (family_protein.json) ou en ajoute une."""
    if request.method == 'GET':
        return JsonResponse({'family': read_json(FAMILY_FILE)})
    return add_family(request)


@require_http_methods(['DELETE'])
@local_only
def delete_family(request):
    """Supprime une famille identifiée par son acronyme."""
    acronym = request.GET.get('acronym', '')
    with FAMILY_LOCK:
        records = read_json(FAMILY_FILE)
        remaining = [r for r in records if family_acronym(r) != acronym.casefold()]
        if len(remaining) == len(records):
            return JsonResponse({'error': 'Family not found'}, status=404)
        write_json(FAMILY_FILE, remaining)
    return JsonResponse({'deleted': acronym})


# ---------------------------------------------------------------------------
# Structures 3D
# ---------------------------------------------------------------------------

@require_GET
def get_rcsb_cif(request):
    """Récupère un fichier CIF depuis le serveur RCSB."""
    protein_id = (request.GET.get('id') or '').strip().upper()
    if not PDB_ID.fullmatch(protein_id):
        return JsonResponse({'error': 'Enter a valid PDB identifier'}, status=400)

    try:
        response = requests.get(f'https://files.rcsb.org/view/{protein_id}.cif', timeout=10)
        response.raise_for_status()
    except requests.RequestException:
        return JsonResponse({'error': 'Unable to retrieve CIF file from RCSB'}, status=502)

    return HttpResponse(response.text, content_type='text/plain; charset=utf-8')