/**
 * Page /explore_proteins/ : liste et filtre les protéines servies par Django.
 *
 * L'API est appelée une seule fois (toutes les protéines, 50 au maximum).
 * La recherche et les filtres sont ensuite appliqués dans le navigateur :
 * le tableau se met à jour immédiatement, sans nouvelle requête.
 *
 * Deux fichiers JSON statiques complètent la page, sans toucher au backend :
 *  - proteins_data.json : comble les champs que l'API ne renvoie pas
 *    (longueur, niveau de désordre...), protéine par protéine, d'après le nom ;
 *  - family_protein.json : fiches de famille, affichées dans l'encart.
 */

// 1. RÉCUPÉRATION DES ÉLÉMENTS HTML

const searchInput = document.getElementById("protein-search");
const searchField = document.getElementById("search-field");
const searchStatus = document.getElementById("search-status");
const familyCard = document.getElementById("family-card");
const proteinTable = document.getElementById("protein-table");
const proteinRows = document.getElementById("protein-rows");
const filtersPanel = document.querySelector(".filters");
const lengthMin = document.getElementById("length-min");
const lengthMax = document.getElementById("length-max");
const lengthMinValue = document.getElementById("length-min-value");
const lengthMaxValue = document.getElementById("length-max-value");
const massMin = document.getElementById("mass-min");
const massMax = document.getElementById("mass-max");
const massMinValue = document.getElementById("mass-min-value");
const massMaxValue = document.getElementById("mass-max-value");
const openDetailsButton = document.getElementById("open-details");
const exportFastaButton = document.getElementById("export-fasta");
const exportCsvButton = document.getElementById("export-csv");

// Nombre maximum de protéines renvoyées par l'API (MAX_RESULTS dans views.py)
const API_LIMIT = 50;

// Chemins des deux fichiers JSON statiques (à adapter à l'emplacement réel)
const PROTEINS_URL = "/static/data/proteins_data.json";
const FAMILY_URL = "/static/data/family_protein.json";

// Texte d'aide de la barre selon le champ choisi dans le sélecteur
const PLACEHOLDERS = {
  name: "Protein or family name, e.g. CAHS, Dsup...",
  uniprot: "UniProt ID, e.g. P0DOW4, J7M799...",
  pdb: "PDB code, e.g. 9RKP, 4R5J...",
  description: "A function or a keyword, e.g. chaperone...",
};

// Toutes les protéines reçues, lignes actuellement affichées (utilisées par
// les exports), ligne choisie et fiches de famille (indexées par acronyme)
let allProteins = [];
let currentResults = [];
let selectedId = null;
let familyInfo = {};

// 2. CHARGEMENT DES DONNÉES

function isEmpty(value) {
  return value === undefined || value === null || value === "";
}

// Noms de champs acceptés pour une même donnée : le champ de gauche est celui
// que le reste du code utilise, ceux de droite sont ses variantes possibles.
const FIELD_ALIASES = {
  pdb_id: ["pdb_code", "pdb"],
  length: ["length_aa", "aa_length", "sequence_length"],
  disorder: ["disorder_level", "disorder_degree"],
  molecular_weight_kda: ["mass_kda", "molecular_weight"],
  structure_type: ["structure"],
};

function unify(protein) {
  const result = Object.assign({}, protein);
  Object.keys(FIELD_ALIASES).forEach(function (field) {
    if (!isEmpty(result[field])) return;
    FIELD_ALIASES[field].forEach(function (alias) {
      if (isEmpty(result[field]) && !isEmpty(result[alias])) result[field] = result[alias];
    });
  });
  return result;
}

// Lit un fichier JSON statique ; renvoie null en cas d'échec (jamais bloquant).
async function fetchJson(url) {
  try {
    const response = await fetch(url);
    if (!response.ok) throw new Error("HTTP " + response.status);
    return await response.json();
  } catch (error) {
    console.warn("Could not load " + url + ":", error);
    return null;
  }
}

// Fiches de famille, indexées par acronyme normalisé
async function loadFamilies() {
  const families = await fetchJson(FAMILY_URL);
  if (!Array.isArray(families)) return;
  families.forEach(function (family) {
    familyInfo[normalize(family.acronym)] = family;
  });
}

// L'API est la référence : le fichier JSON ne fait que remplir les champs
// vides ou absents, d'après le nom de la protéine.
function mergeProteins(apiProteins, fileProteins) {
  const byName = new Map();
  fileProteins.forEach(function (protein) {
    const unified = unify(protein);
    byName.set(normalize(unified.name), unified);
  });

  const base = apiProteins.length > 0 ? apiProteins : Array.from(byName.values());
  const merged = base.map(function (protein) {
    const result = unify(protein);
    const extra = byName.get(normalize(result.name));
    if (extra) {
      Object.keys(extra).forEach(function (key) {
        if (isEmpty(result[key])) result[key] = extra[key];
      });
    }
    return result;
  });

  // Une ligne sans identifiant (données venant du fichier) reçoit un numéro
  merged.forEach(function (protein, index) {
    if (isEmpty(protein.id)) protein.id = index + 1;
  });
  return merged;
}

async function loadProteins() {
  let apiProteins = [];
  let apiError = null;
  try {
    const response = await fetch("/api/proteins/");
    if (!response.ok) throw new Error("HTTP " + response.status);
    const data = await response.json();
    apiProteins = data.results;
  } catch (error) {
    apiError = error;
  }

  const fileProteins = (await fetchJson(PROTEINS_URL)) || [];
  await loadFamilies();

  if (apiError && fileProteins.length === 0) {
    console.error("Erreur de chargement :", apiError);
    proteinRows.innerHTML = "";
    proteinTable.hidden = true;
    familyCard.hidden = true;
    currentResults = [];
    resetSelection();
    exportCsvButton.disabled = exportFastaButton.disabled = true;
    searchStatus.textContent = "Could not load the proteins: " + apiError.message;
    return;
  }

  allProteins = mergeProteins(apiProteins, fileProteins);
  buildFilterOptions();
  setupRanges();
  applyFilters();
}

// 3. AFFICHAGE DES RÉSULTATS

// Texte d'une cellule, ou « — » quand la donnée n'existe pas.
const EMPTY = "\u2014";

function makeCell(text) {
  const cell = document.createElement("td");
  cell.textContent = text || EMPTY;
  return cell;
}

function capitalize(text) {
  return text ? text.charAt(0).toUpperCase() + text.slice(1) : "";
}

// Les données peuvent mélanger anglais et français (« Aucune », « Eleve »...) :
// on les affiche et on les filtre sous une seule forme anglaise.
const LABELS = {
  experimental: "Experimental",
  prediction: "Prediction",
  aucune: "None",
  none: "None",
  eleve: "High",
  high: "High",
  moyen: "Medium",
  moderate: "Medium",
  medium: "Medium",
  faible: "Low",
  low: "Low",
};

// Minuscules et sans accents : sert aux comparaisons (recherche, étiquettes)
function normalize(text) {
  return String(text || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").trim().toLowerCase();
}

function label(value) {
  const key = normalize(value);
  return key ? (LABELS[key] || capitalize(String(value).trim())) : "";
}

// Encart de famille : nom complet, fonction principale, mécanisme.
// textContent (et non innerHTML) : un texte du JSON ne peut pas injecter de HTML.
function renderFamilyCard(family) {
  familyCard.innerHTML = "";
  familyCard.hidden = !family;
  if (!family) return;

  const title = document.createElement("h2");
  title.textContent = family.acronym + " \u2014 " + family.full_name;

  const mainFunction = document.createElement("p");
  mainFunction.textContent = "Main function: " + family.main_function;

  const mechanism = document.createElement("p");
  mechanism.textContent = "Mechanism: " + (family.mechanism ? family.mechanism.process : EMPTY);

  familyCard.append(title, mainFunction, mechanism);
}

function renderProteins(results) {
  proteinRows.innerHTML = "";
  currentResults = results;
  resetSelection();

  results.forEach(function (protein) {
    const row = document.createElement("tr");
    row.dataset.id = protein.id;
    row.title = protein.description || ""; // survol : description complète

    // Colonnes : Name, UniProt ID, PDB code, Length, Mass, Structure, Disorder level
    row.appendChild(makeCell(protein.name));
    row.appendChild(makeCell(protein.uniprot_id));
    row.appendChild(makeCell(protein.pdb_id));
    row.appendChild(makeCell(protein.length ? protein.length + " aa" : ""));
    row.appendChild(makeCell(protein.molecular_weight_kda));
    row.appendChild(makeCell(label(protein.structure_type)));
    row.appendChild(makeCell(label(protein.disorder)));

    proteinRows.appendChild(row);
  });

  const n = results.length;
  const total = allProteins.length;
  proteinTable.hidden = n === 0;
  exportCsvButton.disabled = exportFastaButton.disabled = n === 0;

  let message;
  if (total === 0) message = "No protein in the database.";
  else if (n === 0) message = "No protein found.";
  else if (n === total) message = n + (n === 1 ? " protein" : " proteins");
  else message = n + " of " + total + " proteins";
  if (total >= API_LIMIT) message += " (only the first " + API_LIMIT + " are loaded)";
  searchStatus.textContent = message;
}

// 4. RECHERCHE ET FILTRES (appliqués dans le navigateur)

// Recherche selon le champ choisi dans le sélecteur.
// « Protein name » trouve la protéine ou toute sa famille (CAHS -> CAHS-1, CAHS-8...).
function matchesSearch(protein, term, field) {
  if (!term) return true;
  const wanted = normalize(term);
  const has = function (value) { return normalize(value).includes(wanted); };

  if (field === "uniprot") return has(protein.uniprot_id);
  if (field === "pdb") return has(protein.pdb_id);
  if (field === "description") return has(protein.description);
  return has(protein.name) || has(protein.family);
}

// Curseurs min / max : si les deux sont aux extrémités, rien n'est écarté
// (même une protéine sans valeur) ; dès qu'un curseur bouge, la valeur doit
// exister et être comprise entre les deux.
function matchesRange(value, range) {
  const low = Number(range.min.value);
  const high = Number(range.max.value);
  if (low <= Number(range.min.min) && high >= Number(range.max.max)) return true;
  if (typeof value !== "number") return false;
  return value >= low && value <= high;
}

function checkedValues(name) {
  return Array.from(document.querySelectorAll('input[name="' + name + '"]:checked'))
    .map(function (box) { return box.value; });
}

// Famille à présenter : une seule case cochée, ou une recherche « nom » qui
// correspond exactement à un acronyme ou à un nom complet de famille.
function findFamily(families, term, field) {
  if (families.length === 1) return familyInfo[normalize(families[0])] || null;
  if (families.length === 0 && term && field === "name") {
    const wanted = normalize(term);
    return Object.values(familyInfo).find(function (family) {
      return normalize(family.acronym) === wanted || normalize(family.full_name) === wanted;
    }) || null;
  }
  return null;
}

// Recherche + filtres : une seule fonction, rappelée à chaque changement
function applyFilters() {
  const term = searchInput.value.trim();
  const field = searchField.value;
  const families = checkedValues("family");
  const structures = checkedValues("structure");
  const disorders = checkedValues("disorder");

  const results = allProteins.filter(function (protein) {
    return matchesSearch(protein, term, field)
      && (families.length === 0 || families.includes(FILTER_VALUE.family(protein)))
      && (structures.length === 0 || structures.includes(FILTER_VALUE.structure(protein)))
      && (disorders.length === 0 || disorders.includes(FILTER_VALUE.disorder(protein)))
      && matchesRange(protein.length, RANGES.length)
      && matchesRange(protein.molecular_weight_kda, RANGES.mass);
  });

  renderFamilyCard(findFamily(families, term, field));
  renderProteins(results);
}

// 5. FILTRES : CASES CRÉÉES À PARTIR DES DONNÉES, CURSEURS

// Valeur d'une protéine pour chaque groupe de cases à cocher
const FILTER_VALUE = {
  family: function (protein) { return protein.family || ""; },
  structure: function (protein) { return label(protein.structure_type); },
  disorder: function (protein) { return label(protein.disorder); },
};

// Ordre d'affichage des cases (les autres valeurs suivent par ordre alphabétique)
const OPTION_ORDER = {
  structure: ["Experimental", "Prediction", "None"],
  disorder: ["High", "Medium", "Low", "None"],
};

// Une case par valeur réellement présente dans les données : une nouvelle
// famille ajoutée dans /modif_base/ apparaît toute seule.
function buildFilterOptions() {
  Object.keys(FILTER_VALUE).forEach(function (name) {
    const container = document.getElementById(name + "-options");
    const order = OPTION_ORDER[name] || [];
    const values = Array.from(new Set(
      allProteins.map(function (protein) { return FILTER_VALUE[name](protein); }).filter(Boolean)
    ));

    values.sort(function (a, b) {
      const ia = order.indexOf(a);
      const ib = order.indexOf(b);
      if (ia !== -1 || ib !== -1) return (ia === -1 ? 99 : ia) - (ib === -1 ? 99 : ib);
      return a.localeCompare(b);
    });

    container.innerHTML = "";
    values.forEach(function (value) {
      const option = document.createElement("label");
      const box = document.createElement("input");
      box.type = "checkbox";
      box.name = name;
      box.value = value;
      option.append(box, " " + value);
      container.appendChild(option);
    });
  });
}

// Les deux paires de curseurs : longueur et masse
const RANGES = {
  length: { min: lengthMin, max: lengthMax, minOut: lengthMinValue, maxOut: lengthMaxValue },
  mass: { min: massMin, max: massMax, minOut: massMinValue, maxOut: massMaxValue },
};

// Affiche les valeurs des curseurs et empêche min > max
function syncRange(range, changed) {
  if (Number(range.min.value) > Number(range.max.value)) {
    if (changed === range.min) range.max.value = range.min.value;
    else range.min.value = range.max.value;
  }
  range.minOut.textContent = range.min.value;
  range.maxOut.textContent = range.max.value;
}

// Le maximum de chaque paire s'adapte aux données (arrondi au pas supérieur)
function fitRange(range, values, step) {
  const numbers = values.filter(function (value) { return typeof value === "number"; });
  if (numbers.length > 0) {
    const top = Math.ceil(Math.max.apply(null, numbers) / step) * step;
    range.min.max = range.max.max = top;
    range.min.value = 0;
    range.max.value = top;
  }
  syncRange(range, null);
}

function setupRanges() {
  fitRange(RANGES.length, allProteins.map(function (p) { return p.length; }), 50);
  fitRange(RANGES.mass, allProteins.map(function (p) { return p.molecular_weight_kda; }), 5);
}

// Chaque action de l'utilisateur met le tableau à jour tout de suite
searchInput.addEventListener("input", applyFilters);

// Changer de champ : adapter l'aide de la barre et relancer la recherche
searchField.addEventListener("change", function () {
  searchInput.placeholder = PLACEHOLDERS[searchField.value];
  applyFilters();
});
searchInput.placeholder = PLACEHOLDERS[searchField.value];

filtersPanel.addEventListener("change", function (event) {
  if (event.target.type === "checkbox") applyFilters();
});
filtersPanel.addEventListener("input", function (event) {
  if (event.target.type !== "range") return;
  const range = Object.values(RANGES).find(function (r) {
    return r.min === event.target || r.max === event.target;
  });
  syncRange(range, event.target);
  applyFilters();
});

// 6. SÉLECTION D'UNE LIGNE ET BOUTON « OPEN DETAILS »

function resetSelection() {
  selectedId = null;
  openDetailsButton.disabled = true;
}

function selectRow(row) {
  proteinRows.querySelectorAll("tr.selected").forEach(function (other) {
    other.classList.remove("selected");
  });
  row.classList.add("selected");
  selectedId = row.dataset.id;
  openDetailsButton.disabled = false;
}

// Ouvre la page de détails avec l'identifiant UniProt, sinon le code PDB.
function openDetails() {
  if (!selectedId) return;

  const protein = currentResults.find(function (p) {
    return String(p.id) === String(selectedId);
  });
  if (!protein) return;

  const params = new URLSearchParams();
  if (protein.uniprot_id) {
    params.set("uniprot", protein.uniprot_id);
  } else if (protein.pdb_id) {
    params.set("pdb", protein.pdb_id);
  } else {
    searchStatus.textContent = "No UniProt or PDB identifier for this protein.";
    return;
  }

  window.location.href = "/protein_details/?" + params.toString();
}

proteinRows.addEventListener("click", function (event) {
  const row = event.target.closest("tr");
  if (row) selectRow(row);
});
proteinRows.addEventListener("dblclick", function (event) {
  const row = event.target.closest("tr");
  if (row) {
    selectRow(row);
    openDetails();
  }
});
openDetailsButton.addEventListener("click", openDetails);

// 7. EXPORTS (les protéines actuellement affichées)

function downloadFile(filename, text, type) {
  const link = document.createElement("a");
  link.href = URL.createObjectURL(new Blob([text], { type: type }));
  link.download = filename;
  link.click();
  setTimeout(function () { URL.revokeObjectURL(link.href); }, 1000);
}

const CSV_COLUMNS = [
  "name", "family", "uniprot_id", "pdb_id",
  "length", "molecular_weight_kda", "structure_type", "disorder", "description",
];

// Entoure de guillemets les valeurs contenant virgule, guillemet ou saut de ligne
function csvEscape(value) {
  const text = value === null || value === undefined ? "" : String(value);
  return /[",\r\n]/.test(text) ? '"' + text.replace(/"/g, '""') + '"' : text;
}

function exportCsv() {
  if (currentResults.length === 0) return;
  const lines = [CSV_COLUMNS.join(",")];
  currentResults.forEach(function (protein) {
    lines.push(CSV_COLUMNS.map(function (col) { return csvEscape(protein[col]); }).join(","));
  });
  // \uFEFF : permet à Excel de lire correctement les accents
  downloadFile("proteins.csv", "\uFEFF" + lines.join("\r\n"), "text/csv;charset=utf-8");
}

// FASTA : utilise le champ `sequence` (API ou proteins_data.json)
function exportFasta() {
  const withSequence = currentResults.filter(function (protein) { return protein.sequence; });
  if (withSequence.length === 0) {
    searchStatus.textContent = "No sequence available for these proteins yet.";
    return;
  }
  const text = withSequence.map(function (protein) {
    const id = protein.uniprot_id || protein.pdb_id || "protein_" + protein.id;
    const lines = protein.sequence.replace(/\s+/g, "").match(/.{1,60}/g);
    return ">" + id + " " + protein.name + "\n" + lines.join("\n");
  }).join("\n") + "\n";
  downloadFile("proteins.fasta", text, "text/plain;charset=utf-8");
}

exportCsvButton.addEventListener("click", exportCsv);
exportFastaButton.addEventListener("click", exportFasta);

// Charger les protéines au chargement de la page
loadProteins();
