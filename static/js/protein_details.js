/**
 * Page /protein_details/ : afficher une structure protéique dans Mol*.
 *
 * Sources :
 * - RCSB PDB : structures expérimentales
 * - AlphaFold DB : modèles prédits
 * - Django : descriptions et informations locales des protéines
 */


// ============================================================
// 1. INITIALISATION DU VIEWER MOL*
// ============================================================

let viewer;

const vp = molstar.lib?.plugin?.PluginConfig?.Viewport;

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
// 2. RÉCUPÉRATION DES ÉLÉMENTS HTML
// ============================================================

const form = document.getElementById("prot_form");
const input = document.getElementById("prot");
const message = document.getElementById("message");


// Fonction pour afficher un message
function setMessage(text) {
    if (message) {
        message.textContent = text;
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

    // Récupérer le premier modèle correspondant à l'identifiant UniProt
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
// 6. CHARGEMENT D'UNE STRUCTURE PDB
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

        // Récupérer les informations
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

        // Rechercher le modèle dans AlphaFold
        const prediction = await findAlphaFoldModel(uniprotId);

        if (!prediction) {
            throw new Error("Aucun modèle AlphaFold disponible.");
        }

        // Charger le fichier mmCIF
        setMessage("Chargement du modèle AlphaFold...");

        await loadStructureFromUrl(prediction.cifUrl);

        // Récupérer les informations locales
        await showLocalProteinInfo(uniprotId);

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

    const set = (id, value) => {

        const cell = document.getElementById(id);

        if (cell) {
            cell.textContent = value || "—";
        }
    };

    set("info-id", proteinId);
    set("info-name", "Chargement...");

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

        set("info-name", data.rcsb_polymer_entity?.pdbx_description);
        set("info-length", length && length + " aa");

        // La masse moléculaire RCSB est exprimée en Da
        set(
            "info-weight",
            weight ? (weight / 1000).toFixed(2) + " kDa" : ""
        );

        // Récupérer UniProt si non fourni
        if (!uniprotId) {

            uniprotId =
                data.rcsb_polymer_entity_container_identifiers
                    ?.uniprot_ids?.[0];
        }

        set("info-uniprot", uniprotId);

    } catch (error) {

        console.error("Informations RCSB indisponibles :", error);

        set("info-name", "");
        set("info-length", "");
        set("info-weight", "");
        set("info-uniprot", "");
    }

    // Compléter avec les informations Django
    if (uniprotId) {
        await showLocalProteinInfo(uniprotId);
    }

    set("selected-protein", proteinId);
}


// ============================================================
// 11. INFORMATIONS ISSUES DE LA BASE DJANGO
// ============================================================

async function showLocalProteinInfo(uniprotId) {

    const set = (id, value) => {

        const cell = document.getElementById(id);

        if (cell) {
            cell.textContent = value || "—";
        }
    };

    set("info-uniprot", uniprotId);

    try {

        const response = await fetch("/api/proteins/");

        if (!response.ok) {
            throw new Error("Erreur API Django : " + response.status);
        }

        const localData = await response.json();

        const proteins = localData.results || localData;

        const protein = proteins.find(
            p => p.uniprot_id === uniprotId
        );

        if (protein) {

            set("info-name", protein.name);
            set("info-description", protein.description);

            if (protein.molecular_weight_kda) {
                set(
                    "info-weight",
                    protein.molecular_weight_kda + " kDa"
                );
            }

        } else {

            set(
                "info-description",
                "Description non disponible dans la base locale."
            );
        }

    } catch (error) {

        console.error("Informations Django indisponibles :", error);

        set("info-description", "Informations locales indisponibles.");
    }

    set("selected-protein", uniprotId);
}



// ============================================================
// 12. CHARGEMENT AUTOMATIQUE DEPUIS EXPLORE PROTEINS
// ============================================================

const urlParams = new URLSearchParams(window.location.search);

const uniprotId = urlParams.get("uniprot");
const pdbId = urlParams.get("pdb");

// Chargement automatique selon l'identifiant reçu
if (uniprotId) {

    input.value = uniprotId;

    loadProteinFromUniProt(uniprotId);

} else if (pdbId) {

    input.value = pdbId;

    loadProtein(pdbId);
}


// AUTOCOMPLÉTION DEPUIS LA BASE DE DONNÉES LOCALE

const proteinSearchInput = document.getElementById("prot");
const proteinSearchResults = document.getElementById("search-results");

let localProteins = [];

// Récupérer les protéines depuis Django
async function loadLocalProteins() {
    try {
        const response = await fetch("/api/proteins/");

        if (!response.ok) {
            throw new Error("HTTP " + response.status);
        }

        const data = await response.json();
        localProteins = data.results;

        console.log("Protéines locales chargées :", localProteins);

    } catch (error) {
        console.error("Erreur de chargement des protéines locales :", error);
    }
}

// Afficher les suggestions
function displayProteinSuggestions(query) {
    proteinSearchResults.innerHTML = "";

    if (!query) {
        proteinSearchResults.style.display = "none";
        return;
    }

    const matches = localProteins.filter(protein =>
        protein.name.toLowerCase().includes(query.toLowerCase())
    );

    if (matches.length === 0) {
        proteinSearchResults.style.display = "none";
        return;
    }

    matches.forEach(protein => {
        const button = document.createElement("button");
        button.type = "button";
        button.className = "search-result";

        button.innerHTML = `
            <strong>${protein.name}</strong>
            <small>${protein.uniprot_id || "UniProt indisponible"}</small>
        `;

        button.addEventListener("click", () => {
            proteinSearchInput.value = protein.uniprot_id || protein.pdb_code;

            proteinSearchResults.style.display = "none";

            if (protein.uniprot_id) {
                loadProteinFromUniProt(protein.uniprot_id);
            } else if (protein.pdb_code) {
                loadProtein(protein.pdb_code);
            }
        });

        proteinSearchResults.appendChild(button);
    });

    proteinSearchResults.style.display = "block";
}

// Réagir à la saisie
proteinSearchInput.addEventListener("input", () => {
    displayProteinSuggestions(proteinSearchInput.value.trim());
});

// Charger la base locale au démarrage
loadLocalProteins();