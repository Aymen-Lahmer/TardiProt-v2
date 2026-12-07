/**
 * Page /protein_details/ : afficher une structure protéique dans Mol*.
 *
 * Sources :
 * - RCSB PDB : structures expérimentales et informations (masse, longueur)
 * - AlphaFold DB : modèles prédits
 * - /api/proteins/ (data/proteins_data.json) : descriptions et informations locales
 * - Django (/rcsb/ et /api/proteins/) : fichiers .cif et liste des protéines
 *
 * Ordre du fichier : viewer -> éléments HTML -> recherches -> chargements
 * -> informations -> formulaire -> autocomplétion -> chargement automatique.
 */


// ============================================================
// 1. INITIALISATION DU VIEWER MOL*
// ============================================================

let viewer;

const vp = molstar.lib?.plugin?.PluginConfig?.Viewport;

// Cache le bouton VR et le bouton d'éclairage
const config = vp ? [
    [vp.ShowXR, "never"],
    [vp.ShowIllumination, false],
] : [];

const viewerPromise = molstar.Viewer.create("viewer3", {
    layoutIsExpanded: false,
    layoutShowControls: true,
    layoutShowRemoteState: false,
    layoutShowSequence: true,
    layoutShowLog: false,
    layoutShowLeftPanel: false,
    collapseRightPanel: true,
    viewportShowReset: true,
    viewportShowScreenshotControls: true,
    viewportShowControls: false,
    viewportShowExpand: true,
    viewportShowToggleFullscreen: false,
    viewportShowSettings: true,
    viewportShowSelectionMode: false,
    viewportShowAnimation: false,
    viewportShowTrajectoryControls: false,
    config: config,
});

viewerPromise.then(function (v) {
    viewer = v;
});


// ============================================================
// 2. ÉLÉMENTS HTML
// ============================================================

const form = document.getElementById("prot_form");
const input = document.getElementById("prot");
const message = document.getElementById("message");
const suggestions = document.getElementById("search-results");

// Affiche un message sous la barre de recherche
function setMessage(text) {
    if (message) {
        message.textContent = text;
    }
}

// Écrit une valeur dans une case du tableau ; ignore les cases absentes du HTML
function setCell(id, value) {
    const cell = document.getElementById(id);

    if (cell) {
        cell.textContent = value || "—";
    }
}


// ============================================================
// 3. RECHERCHE D'UNE STRUCTURE PDB À PARTIR D'UN UNIPROT
// ============================================================

async function findPdbStructures(uniprotId) {

    const url = "https://search.rcsb.org/rcsbsearch/v2/query";

    const query = {
        query: {
            type: "terminal",
            service: "text",
            parameters: {
                attribute: "rcsb_polymer_entity_container_identifiers.reference_sequence_identifiers.database_accession",
                operator: "exact_match",
                value: uniprotId
            }
        },
        return_type: "entry",
        request_options: {
            paginate: {
                start: 0,
                rows: 100
            },
            results_content_type: ["experimental"]
        }
    };

    const response = await fetch(url, {
        method: "POST",
        headers: {
            "Content-Type": "application/json"
        },
        body: JSON.stringify(query)
    });

    console.log("Statut HTTP RCSB :", response.status);

    // Aucun résultat
    if (response.status === 204) {
        console.log("Aucune structure PDB trouvée pour :", uniprotId);
        return [];
    }

    if (!response.ok) {
        throw new Error("Erreur RCSB : HTTP " + response.status);
    }

    const data = await response.json();

    const pdbIds = (data.result_set || []).map(
        result => result.identifier
    );

    console.log("Structures PDB trouvées :", pdbIds);

    return pdbIds;
}


// ============================================================
// 4. RECHERCHE D'UN MODÈLE DANS ALPHAFOLD
// ============================================================

async function findAlphaFoldModel(uniprotId) {

    const url =
        `https://alphafold.com/api/prediction/${encodeURIComponent(uniprotId)}`;

    const response = await fetch(url);

    console.log("Statut HTTP AlphaFold :", response.status);

    if (!response.ok) {
        throw new Error("AlphaFold : HTTP " + response.status);
    }

    const predictions = await response.json();

    if (!Array.isArray(predictions) || predictions.length === 0) {
        return null;
    }

    // Prendre le modèle correspondant à l'identifiant UniProt
    const prediction = predictions.find(
        item => item.uniprotAccession === uniprotId
    ) || predictions[0];

    if (!prediction.cifUrl) {
        throw new Error("URL du fichier mmCIF introuvable dans la réponse AlphaFold.");
    }

    console.log("Modèle AlphaFold trouvé :", prediction);

    return prediction;
}


// ============================================================
// 5. CHARGEMENT D'UNE STRUCTURE DANS MOL*
// ============================================================

async function loadStructureFromUrl(cifUrl) {

    // Attendre que le viewer soit prêt
    if (!viewer) {
        viewer = await viewerPromise;
    }

    // Construire la structure
    const builder = molstar.PluginExtensions.mvs.MVSData.createBuilder();

    const structure = builder
        .download({ url: cifUrl })
        .parse({ format: "mmcif" })
        .modelStructure({});

    // Représentation des protéines
    structure
        .component({ selector: "polymer" })
        .representation({ type: "cartoon" })
        .color({ color: "green" });

    // Représentation des ligands
    structure
        .component({ selector: "ligand" })
        .representation({ type: "ball_and_stick" })
        .color({ color: "#cc3399" });

    const mvsData = builder.getState();

    await molstar.PluginExtensions.mvs.loadMVS(
        viewer.plugin,
        mvsData,
        {
            sourceUrl: undefined,
            sanityChecks: true,
            replaceExisting: true,
        }
    );
}


// ============================================================
// 6. CHARGEMENT D'UNE STRUCTURE PDB (via la route Django /rcsb/)
// ============================================================

async function loadProtein(proteinId, uniprotId = null) {

    const url = `/rcsb/?id=${encodeURIComponent(proteinId)}`;

    try {

        setMessage("Chargement de la structure " + proteinId + "...");

        // Vérifier que le fichier CIF est accessible
        const response = await fetch(url);

        if (!response.ok) {
            throw new Error("Erreur HTTP : " + response.status);
        }

        // Charger la structure dans Mol*
        await loadStructureFromUrl(url);

        // Afficher les informations dans le tableau
        await showProteinInfo(proteinId, uniprotId);

        setMessage("Structure PDB " + proteinId + " chargée.");

    } catch (error) {

        console.error("Erreur de chargement PDB :", error);

        setMessage(
            "Erreur lors du chargement de " + proteinId + " : " + error.message
        );

        throw error;
    }
}


// ============================================================
// 7. CHARGEMENT D'UN MODÈLE ALPHAFOLD
// ============================================================

async function loadAlphaFoldProtein(uniprotId) {

    try {

        setMessage("Recherche d'un modèle AlphaFold pour " + uniprotId + "...");

        const prediction = await findAlphaFoldModel(uniprotId);

        if (!prediction) {
            throw new Error("Aucun modèle AlphaFold disponible.");
        }

        setMessage("Chargement du modèle AlphaFold...");

        await loadStructureFromUrl(prediction.cifUrl);

        // Pas de code PDB : on cherche seulement par UniProt
        await showLocalProteinInfo(null, uniprotId);

        setMessage(
            "Modèle AlphaFold " +
            (prediction.modelEntityId || prediction.entryId || "") +
            " chargé pour " + uniprotId
        );

    } catch (error) {

        console.error("Erreur AlphaFold :", error);

        setMessage(
            "Impossible de charger une structure pour " +
            uniprotId + " : " + error.message
        );
    }
}


// ============================================================
// 8. RECHERCHE D'UNE PROTÉINE PAR IDENTIFIANT UNIPROT
// ============================================================

async function loadProteinFromUniProt(uniprotId) {

    setMessage("Recherche des structures pour " + uniprotId + "...");

    try {

        // Première étape : recherche dans la PDB
        const pdbIds = await findPdbStructures(uniprotId);

        if (pdbIds.length > 0) {

            console.log("Structures expérimentales trouvées :", pdbIds);

            // Charger la première structure disponible
            try {

                await loadProtein(pdbIds[0], uniprotId);

                return;

            } catch (error) {

                console.warn(
                    "Impossible de charger la structure PDB. Tentative AlphaFold...",
                    error
                );
            }
        }

    } catch (error) {

        console.warn(
            "Recherche RCSB impossible. Tentative AlphaFold...",
            error
        );
    }

    // Deuxième étape : recherche dans AlphaFold
    await loadAlphaFoldProtein(uniprotId);
}


// Charge une protéine de notre JSON : son code PDB en priorité, sinon AlphaFold
async function loadLocalProtein(protein) {

    if (protein.pdb_id) {

        try {

            await loadProtein(protein.pdb_id, protein.uniprot_id || null);

            return;

        } catch (error) {

            console.warn("Structure PDB indisponible, essai AlphaFold :", error);
        }
    }

    if (protein.uniprot_id) {

        await loadAlphaFoldProtein(protein.uniprot_id);

    } else if (!protein.pdb_id) {

        setMessage("Aucune structure disponible pour " + protein.name + ".");
    }
}


// ============================================================
// 9. FORMULAIRE DE RECHERCHE
// ============================================================

if (form && input) {

    form.addEventListener("submit", async function (event) {

        event.preventDefault();

        const proteinId = input.value.trim().toUpperCase();

        if (!proteinId) {
            return;
        }

        // Expression régulière pour reconnaître un identifiant UniProt
        const isUniProt =
            /^(?:[OPQ][0-9][A-Z0-9]{3}[0-9]|[A-NR-Z][0-9](?:[A-Z][A-Z0-9]{2}[0-9]){1,2})$/.test(proteinId);

        if (isUniProt) {

            await loadProteinFromUniProt(proteinId);

        } else {

            // Sinon, on considère qu'il s'agit d'un identifiant PDB
            try {

                await loadProtein(proteinId);

            } catch (error) {

                console.error("Erreur de recherche PDB :", error);
            }
        }
    });
}


// ============================================================
// 10. INFORMATIONS ISSUES DE LA BASE RCSB
// ============================================================

async function showProteinInfo(proteinId, uniprotId = null) {

    setCell("info-id", proteinId);
    setCell("info-name", "Chargement...");

    try {

        const response = await fetch(
            `https://data.rcsb.org/rest/v1/core/polymer_entity/${proteinId}/1`
        );

        if (!response.ok) {
            throw new Error("HTTP " + response.status);
        }

        const data = await response.json();

        const length = data.entity_poly?.rcsb_sample_sequence_length;
        const weight = data.rcsb_polymer_entity?.formula_weight;

        setCell("info-name", data.rcsb_polymer_entity?.pdbx_description);
        setCell("info-length", length && length + " aa");

        // D'après la documentation de l'API RCSB, formula_weight est déjà en kDa
        setCell("info-weight", weight ? weight.toFixed(2) + " kDa" : "");

        // Récupérer l'UniProt si on ne l'a pas
        if (!uniprotId) {

            uniprotId =
                data.rcsb_polymer_entity_container_identifiers
                    ?.uniprot_ids?.[0];
        }

    } catch (error) {

        console.error("Informations RCSB indisponibles :", error);

        setCell("info-name", "");
        setCell("info-length", "");
        setCell("info-weight", "");
    }

    // Compléter (ou remplacer) avec les informations de notre JSON
    await showLocalProteinInfo(proteinId, uniprotId);
}


// ============================================================
// 11. INFORMATIONS ISSUES DE L'API /api/proteins/ (data/proteins_data.json)
// ============================================================

async function showLocalProteinInfo(pdbId, uniprotId) {

    const list = (value) => (Array.isArray(value) ? value.join(", ") : value);

    // Cases qui ne viennent que de notre JSON (jamais de la PDB)
    const localOnly = [
        "info-structure-type",
        "info-disorder-level",
        "info-localization",
        "info-active-conditions",
        "info-description",
    ];

    try {

        const response = await fetch("/api/proteins/");

        if (!response.ok) {
            throw new Error("HTTP " + response.status);
        }

        const localData = await response.json();

        const proteins = Array.isArray(localData)
            ? localData
            : (localData.results || []);

        // Chercher par code PDB OU par UniProt (insensible à la casse)
        const wantedPdb = String(pdbId || "").trim().toUpperCase();
        const wantedUni = String(uniprotId || "").trim().toUpperCase();

        const protein = proteins.find(
            (p) => (wantedPdb && String(p.pdb_id || "").toUpperCase() === wantedPdb)
                || (wantedUni && String(p.uniprot_id || "").toUpperCase() === wantedUni)
        );

        if (!protein) {

            // Absente de notre JSON : on garde les infos de la PDB déjà affichées
            localOnly.forEach((id) => setCell(id, ""));
            setCell("info-id", pdbId || uniprotId);
            setCell("info-description", "Description non disponible dans la base locale.");

            return;
        }

        setCell("info-name", protein.name);
        setCell("info-id", [protein.pdb_id, protein.uniprot_id].filter(Boolean).join(" · "));
        setCell("info-length", protein.length_aa && protein.length_aa + " aa");
        setCell("info-weight", protein.molecular_weight_kda && protein.molecular_weight_kda + " kDa");
        setCell("info-structure-type", protein.structure_type);
        setCell("info-disorder-level", protein.disorder_level);
        setCell("info-localization", protein.localization);
        setCell("info-active-conditions", list(protein.active_conditions));
        setCell("info-description", protein.description);

    } catch (error) {

        console.error("Informations locales indisponibles :", error);

        setCell("info-description", "Informations locales indisponibles.");
    }
}


// ============================================================
// 12. AUTOCOMPLÉTION DEPUIS LA BASE LOCALE (/api/proteins/)
// ============================================================

let localProteins = [];

// Récupérer les protéines depuis Django
async function loadLocalProteins() {

    try {

        const response = await fetch("/api/proteins/");

        if (!response.ok) {
            throw new Error("HTTP " + response.status);
        }

        const data = await response.json();

        localProteins = data.results || [];

        console.log("Protéines locales chargées :", localProteins);

    } catch (error) {

        console.error("Erreur de chargement des protéines locales :", error);
    }
}

// Afficher les suggestions
function displayProteinSuggestions(query) {

    suggestions.innerHTML = "";

    if (!query) {
        suggestions.style.display = "none";
        return;
    }

    const matches = localProteins.filter(protein =>
        protein.name.toLowerCase().includes(query.toLowerCase())
    );

    if (matches.length === 0) {
        suggestions.style.display = "none";
        return;
    }

    matches.forEach(protein => {

        const button = document.createElement("button");
        button.type = "button";
        button.className = "search-result";

        const title = document.createElement("strong");
        title.textContent = protein.name;

        const code = document.createElement("small");
        code.textContent = protein.pdb_id || protein.uniprot_id || "Aucun identifiant";

        button.append(title, " ", code);

        button.addEventListener("click", () => {

            input.value = protein.pdb_id || protein.uniprot_id || protein.name;

            suggestions.style.display = "none";

            loadLocalProtein(protein);
        });

        suggestions.appendChild(button);
    });

    suggestions.style.display = "block";
}

if (input && suggestions) {

    // Réagir à la saisie
    input.addEventListener("input", () => {
        displayProteinSuggestions(input.value.trim());
    });

    // Fermer la liste en cliquant ailleurs
    document.addEventListener("click", (event) => {
        if (!input.contains(event.target) && !suggestions.contains(event.target)) {
            suggestions.style.display = "none";
        }
    });
}


// ============================================================
// 13. DÉMARRAGE
// ============================================================

// Charger la base locale pour l'autocomplétion
loadLocalProteins();

// Chargement automatique depuis Explore proteins : ?uniprot=... ou ?pdb=...
const urlParams = new URLSearchParams(window.location.search);

const urlUniprot = urlParams.get("uniprot");
const urlPdb = urlParams.get("pdb");

if (urlUniprot) {

    if (input) input.value = urlUniprot;

    loadProteinFromUniProt(urlUniprot);

} else if (urlPdb) {

    if (input) input.value = urlPdb;

    loadProtein(urlPdb).catch(() => { /* l'erreur est déjà affichée par setMessage */ });
}