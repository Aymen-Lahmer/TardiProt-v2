# Tardigrade Atlas — version JavaScript autonome

Django sert les pages et l'API, le navigateur affiche le tardigrade en 3D avec Three.js.
JavaScript natifs pour la scène 3D, plus un script dédié par page secondaire, tous
lisibles de haut en bas.

**Modèle 3D :** tout ce qui concerne le viewer (modèle GLB, scène Three.js,
Three.js) est regroupé dans `static/3dmodel/`, avec son README qui documente
l'origine des données et la licence.

**Données des protéines :** l'API lit et écrit `data/proteins_data.json` et
`data/proteins_private.json`. La page `/modif_base/` permet d'ajouter (avec un
préremplissage possible depuis UniProt ou le PDB) et de supprimer des entrées ;
ces modifications sont limitées aux requêtes provenant de la machine locale. Les
familles suivent le même principe dans `data/family_protein.json` et
`data/family_private.json`, via `/modif_family/`.

**Listes publique et privée :** les deux formulaires proposent une visibilité
*Public* ou *Private*. Public écrit dans `proteins_data.json` /
`family_protein.json` ; Private écrit dans `proteins_private.json` /
`family_private.json`. Les listes publiques sont servies par défaut ; les
listes privées ne le sont qu'avec `?scope=private`, depuis la machine locale
(sinon 403), et n'apparaissent donc jamais pour une requête distante. Les noms de protéines et
les acronymes de familles restent uniques toutes listes confondues. Ce stockage est prévu pour un serveur de développement à un
seul processus. Sauvegardez les JSON avant de les modifier et assurez-vous que
le serveur peut écrire dans son dossier.


## Lancer

```sh
cd tardigrade-explorer
python3 -m venv venv
./venv/bin/pip install -r requirements.txt
./venv/bin/python manage.py runserver
```

Ouvrir http://127.0.0.1:8000.

Aucune migration ni base SQLite n'est nécessaire pour les protéines. Aucun
`collectstatic` n'est nécessaire : Django sert `static/` directement (voir
`tardigradesite/urls.py`).

## Ce que fait le site

- Viewer 3D : orbite à la souris, zoom à la molette, 4 vues (¾, face, côté, dos),
  rotation automatique, reset.
- Bouton **Tardigrade** : ON affiche le modèle ; OFF le remplace par le
  carrousel des familles de protéines. Le zoom reste disponible à la molette.
- Boutons **Public** (raccourci `/`) et **Private** (raccourci `*`) : ouvrent le
  panneau sur la liste publique ou privée servie par l'API Django. Deux onglets,
  **Proteins** et **Families**, choisissent le catalogue, et le champ de recherche
  filtre la liste affichée. Les listes privées ne sont visibles que depuis la
  machine locale.
- Fiche protéine : description, UniProt, masse moléculaire, lien UniProt.
- Carrousel des familles : les familles publiques et privées présentées en cover
  flow, chacune avec une pastille **Public** / **Private**, et une fiche détaillée
  (caractéristiques, applications).
- Barre latérale gauche : 6 liens (Home, Explore Proteins, Protein details,
  Stress response, Add/Delete Protein, Add/Delete Family) qui ouvrent chacun sa
  page dans un nouvel onglet.
- Pages **Add/Delete Protein** (`/modif_base/`) et **Add/Delete Family**
  (`/modif_family/`) : un select Public/Private choisit à la fois la liste
  affichée et la liste où écrire ; les protéines peuvent être préremplies depuis
  un identifiant UniProt ou PDB, les familles ont des lignes répétables pour
  caractéristiques et applications. Écriture réservée à la machine locale.

Le détail des appels de ces deux pages et de l'accueil est dans
[`IMPLEMENTATION.md`](IMPLEMENTATION.md).

## Comment les fichiers s'enchaînent

```
navigateur                            Django
──────────                            ──────
GET /                           ──>   views.index          ──> static/index.html
GET /explore_proteins/          ──>   views.page           ──> static/pages/explore_proteins.html
GET /protein_details/           ──>   views.page           ──> static/pages/protein_details.html
GET /stress/                    ──>   views.page           ──> static/pages/stress.html
GET /modif_base/                ──>   views.page           ──> static/pages/modif_base.html
GET /modif_family/              ──>   views.page           ──> static/pages/modif_family.html
GET /static/js/main.js          ──>   urls.py (serve)      ──> fichier statique
fetch /static/3dmodel/...       ──>   urls.py (serve)      ──> modèle GLB
GET /api/proteins/?scope=…&q=…  ──>   views.proteins       ──> proteins_data.json / proteins_private.json
POST /api/proteins/             ──>   views.add_protein    ──> écrit la liste choisie
GET /api/proteins/import/?…     ──>   import_protein_data  ──> UniProt / RCSB
delete /api/proteins/delete/?…  ──>   delete_protein       ──> retire l'entrée
GET /api/family/?scope=…        ──>   views.family         ──> family_protein.json / family_private.json
POST /api/family/               ──>   views.add_family     ──> écrit la liste choisie
delete /api/family/delete/?…    ──>   delete_family        ──> retire l'entrée
```

Dans le navigateur :

1. `index.html` charge `js/main.js` en module et déclare un **import map** qui
   fait pointer `three` vers `static/3dmodel/vendor/three/`.
2. `main.js` câble l'interface (DOM direct) et charge le modèle GLB avec `GLTFLoader`.
3. `3dmodel/scene.js` crée le rendu, oriente et pose le modèle, puis expose une
   petite API : `setModel`, `setTardigradeVisible`, `setView`, `setRotate`, `reset`.

## Arborescence

```
tardigrade-explorer/
├── manage.py                  commande Django
├── requirements.txt           Django 5.2 + requests
├── README.md
├── tardigradesite/            backend Django
│   ├── settings.py            réglages, chemins de static/, ALLOWED_HOSTS
│   ├── urls.py                pages, API, fichiers statiques, structures .cif distantes
│   ├── views.py               lecture des HTML + API protéines et familles
│   ├── models.py              rappelle que les données sont des fichiers JSON
│   └── wsgi.py
├── data/                      données lues et écrites par l'API (non servies au navigateur)
│   ├── proteins_data.json       protéines publiques
│   ├── proteins_private.json    protéines privées
│   ├── family_protein.json      familles publiques (caractéristiques, applications)
│   ├── family_private.json      familles privées
│   
└── static/                    tout ce que sert le navigateur
    ├── index.html             page d'accueil : viewer 3D, recherche, carrousel des familles
    ├── favicon.svg
    ├── css/
    │   ├── styles.css             accueil et navigation
    │   ├── pages.css              base commune des pages secondaires (en-tête, cartes, formulaires)
    │   ├── explore_proteins.css   grille et filtres de la liste des protéines
    │   └── protein_details.css    viewer Mol*
    ├── js/
    │   ├── main.js                accueil : recherche, fiches, carrousel des familles
    │   ├── explore_proteins.js    liste et filtres via /api/proteins/
    │   ├── protein_details.js     liste les .cif et pilote Mol*
    │   ├── modif_base.js          ajout / suppression de protéines
    │   └── modif_family.js        ajout / suppression de familles
    ├── pages/
    │   ├── explore_proteins.html
    │   ├── protein_details.html
    │   ├── stress.html
    │   ├── modif_base.html
    │   └── modif_family.html
    └── 3dmodel/               viewer autonome
        ├── scene.js             Three.js : caméra, zoom, vues
        ├── water_bear.glb       modèle 3D et texture intégrée
        ├── README.md            origine des données et licences
        └── vendor/three/        Three.js (MIT) + addons (controls, loaders, utils)
```

## Les fichiers

| Fichier | Rôle |
| --- | --- |
| `manage.py` | commande Django (`runserver`) |
| `requirements.txt` | Django 5.2 et requests (structures `.cif` distantes) |
| `tardigradesite/settings.py` | réglages Django et chemins statiques |
| `tardigradesite/urls.py` | routes : pages, API protéines/familles, `.cif` RCSB, fichiers statiques |
| `tardigradesite/views.py` | lecture des HTML, API `/api/proteins/` et `/api/family/`, proxy `.cif` |
| `tardigradesite/models.py` | rappelle que les données sont stockées en JSON |
| `data/proteins_data.json` | source des protéines publiques pour l'API |
| `data/proteins_private.json` | protéines privées, visibles seulement en local |
| `data/family_protein.json` | source des familles publiques pour l'API |
| `data/family_private.json` | familles privées, visibles seulement en local |
| `data/*.cif` | structures 3D servies à la page Protein details |
| `static/index.html` | toute la structure de l'interface d'accueil |
| `static/css/styles.css` | mise en page et responsive de l'accueil |
| `static/js/main.js` | interface : recherche, fiches, contrôles, carrousel des familles |
| `static/3dmodel/` | modèle 3D, scène Three.js et addons — voir [`static/3dmodel/README.md`](static/3dmodel/README.md) |
| `static/3dmodel/water_bear.glb` | modèle 3D et texture intégrée |
| `static/3dmodel/scene.js` | Three.js : caméra, zoom / couche protéines, vues |
| `static/pages/explore_proteins.html` | liste et recherche des protéines via l'API JSON |
| `static/pages/protein_details.html` | viewer Mol* des structures `.cif` |
| `static/pages/stress.html` | page Stress response |
| `static/pages/modif_base.html` | formulaire d'ajout et liste de suppression des protéines |
| `static/pages/modif_family.html` | formulaire d'ajout de familles et liste de suppression |
| `static/css/pages.css` | base commune des pages secondaires : en-tête, recherche, cartes, formulaires |
| `static/css/explore_proteins.css` | grille et filtres de la liste des protéines |
| `static/css/protein_details.css` | styles du viewer Mol* et de sa recherche |
| `static/js/explore_proteins.js` | interroge `/api/proteins/` et rend les cartes |
| `static/js/protein_details.js` | liste les `.cif` et pilote Mol* |
| `static/js/modif_base.js` | ajoute et supprime des protéines via l'API |
| `static/js/modif_family.js` | ajoute et supprime des familles, champs caractéristiques/applications répétables |

### Les deux pages protéines ne mélangent rien

- **Explore Proteins** (`/explore_proteins/`) lit le **JSON des protéines** via
  `/api/proteins/` : du texte (nom, UniProt, masse, description).
- **Protein details** (`/protein_details/`)  charge par Mol* depuis un CDN.

Chacune a son HTML, son JS et, pour le viewer, son CSS. Le seul fichier partagé
est `pages.css`. Aucune des deux ne dépend du code de l'autre.



## Personnaliser

- Taille du modèle à l'écran : `MODEL_HEIGHT` dans `static/3dmodel/scene.js`.
- Ajouter, modifier ou supprimer une protéine : page `/modif_base/` ou fichier
  `data/proteins_data.json` (faire une sauvegarde avant toute modification).
- Ajouter ou supprimer une famille : page `/modif_family/` ou fichier
  `data/family_protein.json`.

## Déplacer ou renommer le dossier

Aucun chemin absolu n'est utilisé : `settings.py` part de `BASE_DIR` et les
modules JS résolvent leurs fichiers avec `import.meta.url`. Le dossier peut être
copié ailleurs (autre disque, autre nom) et relancé tel quel — testé en le
copiant sous un autre nom puis en le lançant depuis ce nouvel emplacement.

Seule exception : le `venv/` s'il a été créé à l'intérieur. Son `python`
fonctionne encore, mais `pip`, `django-admin` et `activate` contiennent le chemin
absolu d'origine. Après un déplacement, le plus simple est de le recréer :

```sh
rm -rf venv
python3 -m venv venv
./venv/bin/pip install -r requirements.txt
```

Il faut Python 3.10+ et Django (dans le venv ou globalement). Le site doit être
servi à la racine du domaine, car les URL statiques commencent par `/static/`.
En production : servir `static/` avec le serveur web, passer `DEBUG = False` et
fournir une vraie `SECRET_KEY`.

## Crédits et licences

- Modèle 3D « Water Bear » par oneillbeck ([Sketchfab](https://sketchfab.com/3d-models/water-bear-6e0ecc9d43ad4cf9a17efab2900f72ee)),
  licence **CC BY 4.0**. L'attribution est conservée dans le panneau
  « Source & scope » du site.
- Three.js, licence MIT (voir `static/3dmodel/vendor/three/`).
- Code de l'application : licence MIT, voir `LICENSE`.

## Modifier les données des protéines

Les informations sont stockées dans `data/proteins_data.json` (public) et
`data/proteins_private.json` (privé). Pour les modifier, utilisez la page
`/modif_base/` ou éditez ces fichiers directement en conservant leur format JSON.
L'API `/api/proteins/` relit le fichier à chaque requête ; après une
modification, un rafraîchissement affiche les données à jour. Les familles
suivent le même schéma avec `family_protein.json` / `family_private.json` et
`/modif_family/`.

Les écritures de l'API sont atomiques et verrouillées dans le processus Django.
Cette solution convient au serveur de développement à un seul processus ; faites
une sauvegarde du fichier avant les modifications.