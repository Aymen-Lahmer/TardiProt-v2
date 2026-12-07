# Implémentation — `modif_base`, `modif_family`, `index.html`

Ce document décrit le fonctionnement exact des trois interfaces, avec les éléments
HTML qu'elles utilisent, les fonctions JavaScript appelées et les requêtes HTTP
envoyées à Django.

Django ne rend aucun template : chaque page est un fichier HTML lu depuis `static/`
par `views.serve_html()` (`Cache-Control: no-cache, must-revalidate`). Le JavaScript
est du JS natif, sans bundler.

## 1. Socle commun

### Routes concernées

| Route | Vue | Fichier servi / effet |
| --- | --- | --- |
| `GET /` | `views.index` | `static/index.html` |
| `GET /modif_base/` | `views.page` | `static/pages/modif_base.html` |
| `GET /modif_family/` | `views.page` | `static/pages/modif_family.html` |
| `GET /api/proteins/` | `views.proteins` → `search_proteins` | lit `data/proteins_<scope>.json` |
| `POST /api/proteins/` | `views.proteins` → `add_protein` | écrit `data/proteins_<scope>.json` |
| `GET /api/proteins/import/` | `views.import_protein_data` | proxy UniProt / RCSB |
| `DELETE /api/proteins/delete/` | `views.delete_protein` | retire une protéine |
| `GET /api/family/` | `views.family` | lit `data/family_<scope>.json` |
| `POST /api/family/` | `views.family` → `add_family` | écrit `data/family_<scope>.json` |
| `DELETE /api/family/delete/` | `views.delete_family` | retire une famille |
| `GET /static/...` | `views.serve_static` | CSS, JS, GLB, Three.js |

`views.page` n'accepte que les noms listés dans `PAGES` :
`explore_proteins`, `protein_details`, `stress`, `modif_base`, `modif_family`.
Tout autre nom renvoie 404. La vue est décorée par `@ensure_csrf_cookie` : c'est
elle qui dépose le cookie `csrftoken` lu ensuite par les deux formulaires.

### Listes publique et privée

```python
PROTEIN_FILES = {'public': DATA_DIR / 'proteins_data.json',
                 'private': DATA_DIR / 'proteins_private.json'}
FAMILY_FILES  = {'public': DATA_DIR / 'family_protein.json',
                 'private': DATA_DIR / 'family_private.json'}
```

- `scope` / `visibility` absents → `public` (`read_scope(..., default='public')`).
- `scope` invalide → **400** `{"error": "visibility must be \"public\" or \"private\""}`.
- `scope=private` demandé depuis une autre machine (`REMOTE_ADDR` non loopback) →
  **403** `{"error": "Private data is only available from this machine"}`.
- Toutes les écritures (POST, DELETE) sont derrière `@local_only` → **403**
  `{"error": "Editing is only available from this machine"}` hors machine locale.
- Chaque fichier a son `threading.Lock` ; `write_json()` écrit dans un fichier
  temporaire du même dossier puis `os.replace()` (jamais de JSON partiel).

### CSRF

Les POST et DELETE envoient l'en-tête `X-CSRFToken` lu dans le cookie
`csrftoken` (fonction `csrfToken()` de chaque script). `CsrfViewMiddleware` est
actif : sans cookie (page ouverte avant le déploiement du décorateur, ou cookie
supprimé), l'écriture échoue en 403. Les GET (`/api/proteins/`,
`/api/family/`, `/api/proteins/import/`) n'ont pas besoin de ce jeton.

### Ce que les deux pages de modification partagent

Même structure : un `<form class="card form" id="add-form">` d'ajout et une
`<section class="card delete-card">` de suppression. Le `<select id="visibility">`
sert **aux deux** : il choisit la liste affichée à droite **et** la liste où sera
écrit l'ajout. Changer la valeur déclenche uniquement le rechargement de la liste
(`change` → `loadProteins` / `loadFamilies`).

Deux zones de message :

- `#form-status` : import, ajout, suppression (succès **et** erreurs) ;
- `#list-status` : chargement, nombre d'entrées, erreurs de chargement de liste.

Les deux scripts sont des scripts classiques (pas de `type="module"`), chargés en
fin de `<body>` ; les styles viennent uniquement de `static/css/pages.css`.

## 2. `static/pages/modif_base.html` + `static/js/modif_base.js`

### Éléments HTML utilisés

| id / name | Rôle |
| --- | --- |
| `#add-form` | formulaire d'ajout (submit intercepté) |
| `#visibility` | select Public/Private (liste + cible d'écriture) |
| `#fill-uniprot`, `#fill-pdb` | boutons d'import UniProt / PDB |
| `#add-button`, `#form-status` | bouton d'ajout, message d'action |
| `#protein-search` | recherche dans la liste de suppression |
| `#protein-list`, `#list-status` | `<ul>` de suppression, message de liste |
| champs `name`, `full_name`, `family`, `localization`, `uniprot_id`, `pdb_id`, `length_aa`, `molecular_weight_kda`, `structure_type`, `disorder_level`, `log2_fc`, `adj_p_value`, `status`, `active_conditions`, `sequence`, `description` | contenu de la protéine |

`<script src="/static/js/modif_base.js"></script>` — le script s'exécute
immédiatement et termine par `loadProteins()`.

### 1. Liste des protéines — `loadProteins()`

```
GET /api/proteins/?scope=public|private[&q=<terme>]
```

- `scope` = valeur courante de `#visibility` ; `q` ajouté seulement si la
  recherche n'est pas vide (`encodeURIComponent`).
- `listStatus` affiche « Loading... », puis le rendu.
- Erreur réseau / HTTP : `listStatus` = `Could not load proteins: <message>`.

Réponse : `{"query": "", "scope": "public", "count": 8, "results": [...]}`.
Chaque résultat est construit par `views.api_record()` :

```json
{"name": "Dsup", "full_name": "…", "family": "…", "uniprot_id": "P0DOW4",
 "pdb_id": "…", "length_aa": 450, "molecular_weight_kda": 42.5,
 "structure_type": "…", "disorder_level": "…", "localization": "…",
 "log2_fc": null, "adj_p_value": null, "status": "…",
 "active_conditions": ["desiccation"], "sequence": "…", "description": "…",
 "id": "Dsup", "pdb_code": "…", "length": 450, "disorder": "…",
 "visibility": "public"}
```

`renderList()` construit pour chaque protéine un `<li>` avec le nom, une ligne
`uniprot_id · <masse> kDa` (ou `—`), et un bouton **Delete**. Le compteur affiché
est le nombre de résultats renvoyés (limité à `MAX_RESULTS = 50` côté serveur).

### 2. Suppression — `deleteProtein(protein, button)`

```js
confirm('Delete "<name>" permanently?')
DELETE /api/proteins/delete/?name=<name>&visibility=<select>
X-CSRFToken: <cookie csrftoken>
```

- Succès : `200 {"deleted": "<name>", "visibility": "public"}` →
  `#form-status` = `Deleted "<name>".` puis `loadProteins()`.
- Introuvable : **404** `{"error": "Protein not found"}`.
- Échec : bouton réactivé, `#form-status` = `Delete failed: <message>`.
- Le serveur accepte aussi l'absence de `visibility` : il cherche alors dans les
  deux listes ; la page envoie toujours la liste courante.

### 3. Import UniProt / PDB — `importProteinData(source, button, idField)`

| Bouton | `source` | Champ lu |
| --- | --- | --- |
| `#fill-uniprot` | `uniprot` | `uniprot_id` |
| `#fill-pdb` | `pdb` | `pdb_id` |

```
GET /api/proteins/import/?source=uniprot|pdb&id=<identifiant>
```

Contrôles serveur : identifiant mis en majuscules et validé par
`UNIPROT_ID = [A-Z0-9]{6,10}` ou `PDB_ID = [A-Z0-9]{4}` ; sinon **400**
`Enter a valid UniProt or PDB identifier`. Appels externes :
`https://rest.uniprot.org/uniprotkb/<id>.json` ou
`https://data.rcsb.org/rest/v1/core/entry/<id>` (timeout 12 s) ; **404**
`<SOURCE> record not found`, autre échec **502** `Could not retrieve data from <SOURCE>`.

Réponse : `{"results": { ... }}`.

| Source | Champs renvoyés par le parseur |
| --- | --- |
| UniProt | `name` (gène, sinon nom complet, sinon accession), `full_name` (« Nom (Organisme) »), `uniprot_id`, `pdb_id` (première référence PDB), `length_aa`, `molecular_weight_kda` (Da/1000), `sequence`, `description` (commentaire FUNCTION) |
| PDB | `name`, `pdb_id`, `structure_type: "Experimental"`, `full_name`, `uniprot_id` (si la référence existe), `length_aa`, `molecular_weight_kda`, `sequence` (seule la première entité du complexe est décrite) |

Identifiant vide : `Enter a UniProt ID first.` / `Enter a PDB ID first.` sans
appel, focus sur le champ. Échec : `Import failed: <message>`.

Le script ne remplit **que les champs vides** : 11 champs texte
(`name`, `full_name`, `family`, `uniprot_id`, `pdb_id`, `structure_type`,
`disorder_level`, `localization`, `status`, `sequence`, `description`) puis
`length_aa` et `molecular_weight_kda`. Les champs absents de la réponse
(`family`, `localization`, etc.) restent donc vides ; les corrections manuelles
sont préservées. Message final : `Imported available <SOURCE> data. Review the
fields before adding.`

### 4. Ajout — submit de `#add-form`

`preventDefault()`, puis `FormData` → objet :

```json
{
  "visibility": "public",
  "name": "Dsup", "full_name": "…", "family": "…", "uniprot_id": "…",
  "pdb_id": "…", "length_aa": 450, "molecular_weight_kda": 42.5,
  "structure_type": "…", "disorder_level": "…", "localization": "…",
  "log2_fc": null, "adj_p_value": null, "status": "…",
  "active_conditions": ["desiccation", "radiation"],
  "sequence": "MSK…", "description": "…"
}
```

Transformations côté navigateur : `trim()` partout ; `active_conditions` découpé
sur les virgules et vidé des valeurs vides ; `sequence` débarrassée de tout
espace ; `length_aa`, `molecular_weight_kda`, `log2_fc`, `adj_p_value` convertis
en nombre ou `null` si vides. `name` vide → message `Name is required.` sans appel.

```
POST /api/proteins/
Content-Type: application/json
X-CSRFToken: <cookie csrftoken>
```

Validation serveur (`views.protein_payload`) :

| Champ | Règle |
| --- | --- |
| `name` | requis, ≤ 120 caractères, unique **toutes listes confondues** (comparaison en minuscules) → sinon **409** `A protein with this name already exists` |
| `full_name` / `family` / `localization` | ≤ 240 / 120 / 120 |
| `uniprot_id`, `pdb_id` | ≤ 20 |
| `structure_type`, `disorder_level`, `status` | ≤ 60 |
| `sequence`, `description` | pas de limite |
| `length_aa` | nombre entier ≥ 0 |
| `molecular_weight_kda` | nombre ≥ 0 |
| `log2_fc` | nombre fini |
| `adj_p_value` | nombre entre 0 et 1 |
| `active_conditions` | liste de textes |

Pendant l'appel `#form-status` affiche `Saving...` ; un échec donne
`Add failed: <message>` et réactive le bouton. Réponse **201** : l'enregistrement
complet + `id`, `pdb_code`, `length`, `disorder`, `visibility`. Succès :
`addForm.reset()` (le select revient donc à
`public`), message `Added "<name>".`, puis `loadProteins()` — la liste affichée
redevient celle du select, c'est-à-dire la liste publique.

### 5. Recherche

`input` sur `#protein-search` → debounce 250 ms → `currentQuery` puis
`loadProteins()`, donc une requête API avec `q`. Le filtrage est fait par le
serveur sur `name`, `uniprot_id` et `description` (champs par défaut de
`SEARCH_FIELDS`, la page n'envoyant pas de paramètre `field`).

## 3. `static/pages/modif_family.html` + `static/js/modif_family.js`

### Éléments HTML utilisés

| id / name | Rôle |
| --- | --- |
| `#add-form`, `#visibility` | formulaire d'ajout, select Public/Private |
| `acronym`, `full_name`, `source_organism`, `studied_species`, `main_function` | identité de la famille |
| `mechanism_process`, `example_proteins`, `protection_mode`, `reversibility` | bloc `mechanism` |
| `#characteristics-list` | conteneur des lignes `caractéristiques` |
| `#applications-list` | conteneur des lignes `applications` |
| boutons `[data-add="characteristics"]` / `[data-add="applications"]` | ajoutent une ligne |
| `#add-button`, `#form-status` | ajout et message d'action |
| `#family-search`, `#family-list`, `#list-status` | recherche et liste de suppression |

### 1. Lignes répétables

`repeatedFields` décrit les deux sections :

| Section | Objet produit | Champs (`data-key`) |
| --- | --- | --- |
| `characteristics` | `{property, description}` | `property` (input), `description` (textarea) |
| `applications` | `{field, goal}` | `field` (input), `goal` (input) |

`addRow(name)` crée un `.repeat-row` contenant un `.form-row` de labels `.field`
et un bouton `.repeat-remove`. Supprimer la dernière ligne en recrée une vide.
`rows(name)` relit toutes les lignes et ignore celles dont tous les champs sont
vides. `resetRows()` remet une ligne vide par section. Une ligne vide est créée
au chargement pour chaque section.

### 2. Liste des familles — `loadFamilies()`

```
GET /api/family/?scope=public|private
```

Réponse : `{"family": [...], "scope": "public"}`. Le fichier mélange deux formes :
`{"protein_family": {…}}` et la famille à plat ; `familyInfo(entry)` renvoie
`entry.protein_family || entry`. Les familles normalisées sont stockées dans
`familiesCache` (aucun `visibility` par entrée).

`renderList()` filtre **côté navigateur** (pas de rappel serveur) sur
`acronym`, `full_name` et `main_function`, en minuscules, avec
`String(value || "")` pour tolérer les champs absents. Chaque ligne affiche
l'acronyme, le nom complet et un bouton **Delete**. Si le chargement échoue, la
liste est vidée et `#list-status` affiche `Could not load families: …`.

La recherche (`input` sur `#family-search`) ne fait que `renderList(familiesCache)`.

### 3. Suppression — `deleteFamily(info, button)`

```js
confirm('Delete the "<acronym>" family permanently?')
DELETE /api/family/delete/?acronym=<acronym>&visibility=<select>
X-CSRFToken: <cookie csrftoken>
```

Succès : `200 {"deleted": "<acronym>", "visibility": "public"}` → message
`Deleted "<acronym>".` dans `#form-status` puis `loadFamilies()`. Introuvable :
**404** `{"error": "Family not found"}` (comparaison insensible à la casse). Sans
`visibility`, le serveur cherche dans les deux listes.

### 4. Ajout — submit de `#add-form`

```json
{
  "visibility": "public",
  "acronym": "CAHS",
  "full_name": "Cytoplasmic Abundant Heat Soluble",
  "source_organism": "Tardigrades",
  "studied_species": ["Hypsibius exemplaris"],
  "main_function": "…",
  "characteristics": [{"property": "Thermosoluble", "description": "…"}],
  "mechanism": {
    "process": "…",
    "example_proteins": ["CAHS-8", "CAHS D"],
    "protection_mode": "…",
    "reversibility": "…"
  },
  "applications": [{"field": "Biotechnology", "goal": "…"}]
}
```

`studied_species` et `example_proteins` acceptent une valeur par ligne **ou**
séparée par des virgules (`lines()` : `split(/[\n,]/)`, trim, vides supprimés).
`acronym` vide → `Acronym is required.` sans appel.

```
POST /api/family/
Content-Type: application/json
X-CSRFToken: <cookie csrftoken>
```

Validation serveur (`views.family_payload`) :

| Champ | Règle |
| --- | --- |
| `acronym` | requis, ≤ 40, unique **toutes listes confondues** (casse ignorée) → sinon **409** `A family with this acronym already exists` |
| `full_name`, `source_organism` | ≤ 240 |
| `main_function` | ≤ 2000 |
| `process`, `protection_mode`, `reversibility` | ≤ 2000 |
| `studied_species`, `example_proteins` | listes de textes |
| `characteristics` | liste d'objets `{property, description}` (textes ≤ 1000), objets entièrement vides ignorés |
| `applications` | liste d'objets `{field, goal}` (textes ≤ 1000), objets vides ignorés |

Réponse **201** : l'entrée complète + `visibility`. Succès : `addForm.reset()`,
`resetRows()`, message `Added "<acronym>".`, puis `loadFamilies()` (retour à la
liste du select, donc publique).

## 4. `static/index.html` + `static/js/main.js`

### Chargement

```html
<link rel="stylesheet" href="/static/css/styles.css" />
<script type="importmap">
  {"imports": {"three": "/static/3dmodel/vendor/three/three.module.js",
               "three/addons/": "/static/3dmodel/vendor/three/addons/"}}
</script>
<script type="module" src="/static/js/main.js"></script>
```

Aucun template Django : le fichier est servi tel quel. L'import map permet aux
modules d'écrire `import * as THREE from 'three'`.

### Modules et appels croisés

```
main.js
├── three/addons/loaders/GLTFLoader.js
├── ../3dmodel/scene.js                 → createTardigradeScene(#scene)
├── ./home-proteins.js                  ← cancelProteinSearch, closeDetails, showProteinList
└── ./home-families.js                  ← cancelFamilyList, closeFamilyCover,
                                            openFamilyCover, renderFamilyDeck, showFamilyList

home-proteins.js → main.js              (closePanels)
home-families.js → main.js              (closePanels)
                 → home-proteins.js     (familySections, openDetails, renderMeta, renderSections)
```

`main.js` et `home-proteins.js` s'importent mutuellement : c'est licite car les
appels ont lieu après l'évaluation des modules (au clic, au chargement des
données), pas pendant l'initialisation.

### Éléments HTML

| id | Rôle |
| --- | --- |
| `#scene` | hôte du canvas Three.js |
| `#public-toggle`, `#private-toggle` | ouvrent le catalogue sur la liste publique / privée |
| `#about-toggle`, `#about`, `#about-close` | panneau « Source & scope » |
| `#search-panel`, `#search-title`, `#search-close` | panneau catalogue et son titre |
| `#proteins-pane` | conteneur des onglets, de la recherche et des résultats |
| `#tab-proteins`, `#tab-families` | choix du catalogue (protéines / familles) |
| `#protein-search` | champ de filtre commun aux deux catalogues |
| `#protein-results`, `#proteins-note` | résultats et message |
| `#family-deck`, `#family-deck-cards`, `#family-deck-note` | carrousel cover flow |
| `#family-expanded` (+ `-close`, `-title`, `-description`, `-meta`, `-body`, `-visibility`) | fiche famille dépliée |
| `#details`, `#detail-kind`, `#detail-title`, `#detail-description`, `#detail-meta`, `#detail-sections`, `#detail-link`, `#detail-close` | fiche protéine / famille |
| `#model-toggle` | bascule Water bear ↔ Proteins |
| `[data-view]`, `#rotate-toggle`, `#reset-view` | caméra |
| `#loading`, `#loading-detail`, `#error`, `#error-message`, `#error-reload` | overlays |

Le menu de gauche est fait de simples liens vers `/explore_proteins/`,
`/protein_details/`, `/stress/`, `/modif_base/`, `/modif_family/` (nouvel onglet).

### État et fonctions du catalogue

| Variable / fonction | Rôle |
| --- | --- |
| `listScope` | `'public'` ou `'private'` |
| `listKind` | `'proteins'` ou `'families'` |
| `listTimer` | identifiant du debounce de 250 ms |
| `openPanel(id)` / `closePanel(id)` / `closePanels(except)` | panneaux internes (`search-panel`, `about`) et fiche `#details` |
| `openScopePanel(scope)` | mémorise la liste, ouvre le panneau, vide le champ, `loadList('')`, focus + sélection |
| `switchListKind(kind)` | change d'onglet sans changer de liste ; vide le champ puis `loadList('')` |
| `loadList(term)` | met le titre (`Public proteins`, `Private families`…), annule l'autre catalogue (`cancelProteinSearch` / `cancelFamilyList`), appelle `showProteinList(scope, term)` ou `showFamilyList(scope, term)` |

### Requêtes envoyées par la page d'accueil

| Requête | Émetteur | Détail |
| --- | --- | --- |
| `GET /static/3dmodel/water_bear.glb` | `boot()` via `GLTFLoader.loadAsync` | puis `scene.setModel(gltf.scene)` |
| `GET /api/proteins/?scope=<scope>&q=<terme>` | `home-proteins.searchProteins` | `q` omis si vide ; `AbortController` annule la requête précédente ; 403 → « Private proteins are only available from this machine. » |
| `GET /api/family/?scope=<scope>` | `home-families.fetchFamilies` | résultat mis en cache par scope (`Map`) ; 403 → « Private families are only available from this machine. » |

Réponses exploitées : `results` (protéines) et `family` (familles). Les
protéines sont rendues dans `#protein-results` (nom, description, `uniprot_id`),
un clic ouvre `#details` via `showProtein` → `openDetails`. Les familles y sont
rendues par `showFamilyList` (acronyme, nom complet, première espèce) et un clic
ouvre `openFamilyDetails` → `openDetails` avec les sections de `familySections`.

### Carrousel des familles

`renderFamilyDeck()` est appelé une fois au démarrage (`main.js`). Il charge
**les deux** listes. Le conteneur `#family-deck` reste masqué tant que la vue
« Proteins » n'est pas activée avec `#model-toggle` : `setTardigradeVisible()`
le montre quand le modèle disparaît, et les cartes sont déjà construites.

```js
Promise.all([fetchFamilies('public'), fetchFamilies('private').catch(() => [])])
```

La liste privée est ignorée si elle est inaccessible (403 hors machine locale).
Les pochettes sont des `<button class="family-cover">` avec un badge
`.visibility-tag` (`data-scope="public|private"`). Survol / focus →
`focusFamilyCover(index)` ; flèches gauche/droite → pochette voisine ; clic →
`openFamilyCover(info)` qui remplit `#family-expanded` (dont le badge
`#family-expanded-visibility`) et ferme les panneaux. `closeFamilyCover()`
referme et rend le focus à la pochette d'origine.

### Événements

| Élément | Événement | Effet |
| --- | --- | --- |
| `#public-toggle` / `#private-toggle` | `click` | `openScopePanel('public' / 'private')` |
| `#search-close` | `click` | ferme `#search-panel` |
| `#tab-proteins` / `#tab-families` | `click` | `switchListKind('proteins' / 'families')` |
| `#protein-search` | `input` | debounce 250 ms → `loadList(term)` |
| `#model-toggle` | `click` | `setTardigradeVisible(...)` ; masque `#family-deck` et ferme la fiche famille en vue Water bear |
| `[data-view]` | `click` | `scene.setView(...)`, bouton actif, rotation coupée |
| `#rotate-toggle` | `click` | `setRotate(...)` |
| `#reset-view` | `click` | `resetStudio()` : vue ¾, rotation off, modèle visible, panneaux fermés |
| `#detail-close` | `click` | `closeDetails()` |
| `#family-expanded-close`, clic sur le fond `#family-expanded` | `click` | `closeFamilyCover()` |
| `#about-toggle`, `#about-close` | `click` | ouvre / ferme `#about` |
| `#error-reload` | `click` | `location.reload()` |
| `document` | `keydown` | `/` → Public, `*` → Private, `Escape` → ferme panneaux et fiche famille (les deux premiers ignorés pendant la saisie dans un input/textarea) |

### Démarrage et erreurs

`main.js` crée la scène immédiatement (`createTardigradeScene($('scene'))`) ;
une exception WebGL affiche `#error`. `boot()` charge le GLB, appelle
`scene.setModel()`, masque `#loading` (ou affiche `#error-message`). Après quoi
`renderFamilyDeck()` remplit le carrousel.

## 5. Ajouter un champ de bout en bout

1. Champ dans le HTML de la page concernée (même nom que la clé JSON).
2. `modif_base.js` : ajouter le nom dans `textFields` (import) et dans `payload`
   (submit) ; `modif_family.js` : ajouter dans l'objet `payload`.
3. `views.py` : limite dans `PROTEIN_TEXT_LIMITS` (ou `family_payload`), ordre
   dans `PROTEIN_FIELDS` si le fichier doit suivre un ordre précis.
4. `static/js/home-proteins.js` / `home-families.js` pour l'affichage dans les
   fiches, et `static/css/styles.css` si un style dédié est nécessaire.
