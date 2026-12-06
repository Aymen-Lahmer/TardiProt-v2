# Rapport : besoins et implémentation des pages TardiProt

## 1. Définitions

Un **besoin fonctionnel** décrit ce que le système doit permettre de faire. Par exemple : ajouter une famille de protéines.

Un **besoin non fonctionnel** décrit une qualité ou une contrainte du système. Par exemple : limiter les modifications aux requêtes provenant de la machine locale.

L’**implémentation** désigne les moyens techniques utilisés pour répondre à ces besoins : fichiers HTML, CSS, JavaScript, routes HTTP, vues Django et fichiers de données. Une requête HTTP n’est donc pas, à elle seule, un besoin fonctionnel ou non fonctionnel ; elle contribue à leur réalisation.

Les besoins ci-dessous sont déduits du code et du README du projet. Les qualités proposées ne sont pas toutes mesurées ni vérifiées.

## 2. Page d’accueil : `index.html`

### Besoins fonctionnels

- Afficher un modèle 3D de tardigrade.
- Permettre de manipuler la vue : orbite, zoom, changement d’orientation, rotation automatique et réinitialisation.
- Permettre de rechercher une protéine et de consulter ses informations.
- Présenter les familles de protéines et leurs informations.
- Donner accès aux autres pages du site et aux informations sur la source du modèle.

### Besoins non fonctionnels

| Besoin | Description et éléments existants |
| --- | --- |
| Ergonomie | L’interface doit être compréhensible, avec des commandes identifiables et une navigation claire. |
| Adaptabilité | La page doit pouvoir s’afficher sur différentes tailles d’écran ; le CSS contient des règles adaptées à la largeur de l’écran. |
| Accessibilité | La page doit être utilisable au clavier et fournir des descriptions aux technologies d’assistance. Le HTML utilise notamment des attributs ARIA et le CSS prévoit un indicateur de focus. |
| Performance | Le modèle 3D et les résultats doivent se charger dans un délai acceptable sans ralentir excessivement l’appareil. Le rendu limite déjà la résolution utilisée selon la taille de l’écran. |
| Compatibilité | La page nécessite un navigateur compatible avec les modules JavaScript, les import maps et le rendu 3D utilisé par Three.js. |
| Fiabilité | La page doit informer l’utilisateur en cas d’échec de chargement du modèle ou des données. Des messages d’erreur et un bouton de rechargement sont prévus. |
| Maintenabilité | La structure HTML, les styles, le JavaScript et la scène 3D sont séparés pour faciliter les modifications. |
| Sécurité | Les données affichées et les liens externes doivent être traités de manière sûre ; le serveur doit être configuré correctement pour la production. |
| Respect des licences | L’attribution du modèle 3D doit être conservée ; elle apparaît dans le panneau « Source & scope ». |

### Implémentation

- `static/index.html` définit la structure de la page : navigation, zone 3D, recherche, commandes et panneaux d’information.
- `static/css/styles.css` gère la mise en forme et les règles d’adaptation aux écrans.
- `static/js/main.js` gère les interactions et appelle les API Django.
- `static/3dmodel/scene.js` utilise Three.js pour afficher et manipuler le modèle 3D.
- Dans `tardigradesite/urls.py`, la route `/` appelle `views.index`, qui renvoie le fichier HTML.

**Exemple : recherche d’une protéine**

1. L’utilisateur saisit un nom de protéine.
2. `main.js` envoie une requête `GET` à `/api/proteins/?q=...`.
3. Django recherche les données dans `static/data/proteins_data.json`.
4. Les résultats sont renvoyés en JSON et affichés dans la page.

## 3. Gestion des protéines : `modif_base.html`

### Besoins fonctionnels

- Ajouter une protéine à partir d’un formulaire.
- Afficher et rechercher les protéines enregistrées.
- Supprimer une protéine après confirmation.
- Préremplir les champs disponibles à partir d’un identifiant UniProt ou PDB.
- Informer l’utilisateur du résultat des opérations.

### Besoins non fonctionnels

| Besoin | Description et éléments existants |
| --- | --- |
| Sécurité | Les ajouts et suppressions sont limités aux requêtes provenant de la machine locale et utilisent un jeton CSRF. |
| Intégrité des données | Le serveur refuse les données invalides et les doublons ; il vérifie notamment le nom et les champs numériques. |
| Protection contre les erreurs | Une confirmation est demandée avant chaque suppression. |
| Fiabilité du stockage | Les écritures du fichier JSON sont atomiques et protégées par un verrou dans le processus Django. |
| Sauvegarde | Le README recommande de sauvegarder `proteins_data.json` avant modification pour pouvoir récupérer les données. |
| Ergonomie | Les champs sont identifiés et des messages indiquent la progression, le succès ou l’échec des opérations. |
| Accessibilité | La page utilise des labels et des zones de statut annoncées avec ARIA ; l’utilisation au clavier et l’accessibilité complète restent à vérifier. |
| Performance | La recherche attend 250 ms après la saisie avant d’interroger l’API, qui renvoie au maximum 50 résultats. |
| Disponibilité des imports | Les erreurs d’accès à UniProt ou PDB sont indiquées ; la saisie manuelle reste possible. |
| Maintenabilité | L’interface, son comportement et la validation sont séparés entre HTML, JavaScript et Django. |

### Implémentation

- `static/pages/modif_base.html` contient le formulaire d’ajout, la recherche et la liste de suppression. La page est accessible à `/modif_base/`.
- `static/css/pages.css` définit les styles communs aux pages secondaires.
- `static/js/modif_base.js` récupère les données du formulaire, appelle l’API et affiche les résultats et les erreurs.
- `tardigradesite/views.py` valide les données et lit ou modifie `static/data/proteins_data.json`.

**Ajout d’une protéine**

1. L’utilisateur remplit le formulaire.
2. JavaScript envoie les données en JSON par une requête `POST` à `/api/proteins/`.
3. Django vérifie les données, notamment le nom et l’absence de doublon.
4. Si elles sont valides, la protéine est enregistrée dans le fichier JSON.

Pour la **suppression**, JavaScript demande une confirmation puis envoie une requête `DELETE` à `/api/proteins/delete/`. Pour le préremplissage, il appelle `/api/proteins/import/` avec la source et l’identifiant ; le serveur interroge ensuite UniProt ou PDB.

## 4. Gestion des familles : `modif_family.html`

### Besoins fonctionnels

- Ajouter une famille de protéines avec ses informations, caractéristiques et applications.
- Afficher et rechercher les familles enregistrées.
- Supprimer une famille après confirmation.
- Informer l’utilisateur du résultat des opérations.

### Besoins non fonctionnels

| Besoin | Description et éléments existants |
| --- | --- |
| Sécurité | Les ajouts et suppressions sont limités aux requêtes provenant de la machine locale et utilisent un jeton CSRF. |
| Intégrité des données | Le serveur refuse une famille sans acronyme ou avec un acronyme déjà utilisé ; il vérifie aussi la structure et la longueur de certains champs. |
| Protection contre les erreurs | Une confirmation est demandée avant la suppression d’une famille. |
| Fiabilité du stockage | Les écritures de `family_protein.json` sont atomiques et protégées par un verrou dans le processus Django. |
| Sauvegarde | Le README recommande de sauvegarder le fichier JSON avant modification. |
| Ergonomie | Les champs sont identifiés et les lignes de caractéristiques et d’applications peuvent être ajoutées ou retirées. |
| Gestion des erreurs | La page affiche des messages en cas d’échec, ainsi que des messages de progression et de confirmation. |
| Accessibilité | La page utilise des labels et des zones de statut `aria-live` ; l’utilisation au clavier et l’accessibilité complète restent à vérifier. |
| Performance | Les familles chargées sont filtrées dans le navigateur, sans nouvelle requête à chaque saisie. |
| Maintenabilité | Le HTML, le JavaScript et la validation côté serveur sont séparés. |

### Implémentation

- `static/pages/modif_family.html` contient le formulaire, les sections de caractéristiques et d’applications et la liste des familles. La page est accessible à `/modif_family/`.
- `static/css/pages.css` définit les styles communs aux pages secondaires.
- `static/js/modif_family.js` gère les lignes ajoutables, le formulaire et le filtrage local de la liste.
- `tardigradesite/views.py` valide les données et lit ou modifie `static/data/family_protein.json`.

**Ajout d’une famille**

1. L’utilisateur saisit l’acronyme et les informations de la famille.
2. JavaScript rassemble les champs, y compris les caractéristiques et les applications.
3. Une requête `POST` est envoyée à `/api/family/`.
4. Django vérifie les données et l’unicité de l’acronyme, puis enregistre la famille dans le fichier JSON.

Pour la **suppression**, une confirmation est demandée avant l’envoi d’une requête `DELETE` à `/api/family/delete/`.

## 5. Limites et vérifications

- La restriction aux requêtes locales ne remplace pas un système d’authentification.
- Les fichiers JSON et les verrous en mémoire sont prévus pour un serveur de développement à un seul processus.
- La liste des protéines est limitée à 50 résultats par recherche.
- La présence d’attributs ARIA ne garantit pas, à elle seule, l’accessibilité complète des pages.
- Les besoins de performance, d’accessibilité et d’adaptabilité doivent être précisés par des critères mesurables et vérifiés. Par exemple : définir un temps de chargement cible, les tailles d’écran prises en charge et le niveau d’accessibilité attendu.
