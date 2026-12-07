
const addForm = document.getElementById("add-form");
const addButton = document.getElementById("add-button");
const formStatus = document.getElementById("form-status");
const proteinList = document.getElementById("protein-list");
const listStatus = document.getElementById("list-status");
const searchInput = document.getElementById("protein-search");
const visibilitySelect = document.getElementById("visibility");

const EMPTY = "\u2014";

function csrfToken() {
  const cookie = document.cookie.split('; ').find(function (part) { return part.startsWith('csrftoken='); });
  return cookie ? decodeURIComponent(cookie.slice('csrftoken='.length)) : '';
}

// Terme tapé dans la recherche (vide = toute la base)
let currentQuery = "";
let searchTimer = null;

function setStatus(node, message, isError) {
  node.textContent = message || "";
  node.style.color = isError ? "#c2554f" : "";
}

// 1. LISTE DES PROTÉINES

async function loadProteins() {
  listStatus.textContent = "Loading...";
  try {
    const url = "/api/proteins/?scope=" + encodeURIComponent(visibilitySelect.value)
      + (currentQuery ? "&q=" + encodeURIComponent(currentQuery) : "");
    const response = await fetch(url);
    if (!response.ok) throw new Error("HTTP " + response.status);
    const data = await response.json();
    renderList(data.results);
  } catch (error) {
    listStatus.textContent = "Could not load proteins: " + error.message;
  }
}

function renderList(proteins) {
  proteinList.innerHTML = "";

  proteins.forEach(function (protein) {
    const item = document.createElement("li");

    const label = document.createElement("span");
    label.className = "protein-name";

    const name = document.createElement("span");
    name.textContent = protein.name;
    label.appendChild(name);

    const details = [protein.uniprot_id, protein.molecular_weight_kda ? protein.molecular_weight_kda + " kDa" : ""]
      .filter(Boolean)
      .join(" · ");
    const small = document.createElement("small");
    small.textContent = details || EMPTY;
    label.appendChild(small);

    const button = document.createElement("button");
    button.type = "button";
    button.textContent = "Delete";
    button.addEventListener("click", function () {
      deleteProtein(protein, button);
    });

    item.appendChild(label);
    item.appendChild(button);
    proteinList.appendChild(item);
  });

  const count = proteins.length + (proteins.length === 1 ? " protein" : " proteins");
  if (currentQuery) {
    listStatus.textContent = proteins.length
      ? count + " matching \"" + currentQuery + "\"."
      : "No protein matching \"" + currentQuery + "\": it is not in the database yet.";
  } else {
    listStatus.textContent = proteins.length
      ? count + " in the database."
      : "No protein in the database yet.";
  }
}

async function deleteProtein(protein, button) {
  if (!confirm('Delete "' + protein.name + '" permanently?')) return;

  button.disabled = true;
  try {
    const response = await fetch("/api/proteins/delete/?name=" + encodeURIComponent(protein.name)
      + "&visibility=" + encodeURIComponent(visibilitySelect.value), {
      method: "DELETE",
      headers: { "X-CSRFToken": csrfToken() },
    });
    const data = await response.json().catch(function () { return {}; });
    if (!response.ok) throw new Error(data.error || "HTTP " + response.status);
    setStatus(formStatus, 'Deleted "' + protein.name + '".', false);
    await loadProteins();
  } catch (error) {
    button.disabled = false;
    setStatus(formStatus, "Delete failed: " + error.message, true);
  }
}

// Remplit uniquement les champs vides afin de préserver les corrections manuelles.
async function importProteinData(source, button, idField) {
  const identifier = addForm.elements.namedItem(idField).value.trim();
  if (!identifier) {
    setStatus(formStatus, "Enter a " + (source === "uniprot" ? "UniProt" : "PDB") + " ID first.", true);
    addForm.elements.namedItem(idField).focus();
    return;
  }

  button.disabled = true;
  setStatus(formStatus, "Looking up " + source.toUpperCase() + "…", false);
  try {
    const params = new URLSearchParams({ source: source, id: identifier });
    const response = await fetch("/api/proteins/import/?" + params.toString());
    const data = await response.json().catch(function () { return {}; });
    if (!response.ok) throw new Error(data.error || "HTTP " + response.status);

    const result = data.results || {};
    const textFields = ["name", "full_name", "family", "uniprot_id", "pdb_id", "structure_type",
      "disorder_level", "localization", "status", "sequence", "description"];
    textFields.forEach(function (field) {
      const input = addForm.elements.namedItem(field);
      if (input && !input.value.trim() && typeof result[field] === "string" && result[field]) {
        input.value = result[field];
      }
    });
    ["length_aa", "molecular_weight_kda"].forEach(function (field) {
      const input = addForm.elements.namedItem(field);
      if (input && !input.value && result[field] != null) input.value = result[field];
    });
    setStatus(formStatus, "Imported available " + source.toUpperCase() + " data. Review the fields before adding.", false);
  } catch (error) {
    setStatus(formStatus, "Import failed: " + error.message, true);
  } finally {
    button.disabled = false;
  }
}

document.getElementById("fill-uniprot").addEventListener("click", function () {
  importProteinData("uniprot", this, "uniprot_id");
});
document.getElementById("fill-pdb").addEventListener("click", function () {
  importProteinData("pdb", this, "pdb_id");
});

// 2. AJOUT D'UNE PROTÉINE

addForm.addEventListener("submit", async function (event) {
  event.preventDefault();

  const formData = new FormData(addForm);
  const payload = {
    visibility: visibilitySelect.value,
    name: (formData.get("name") || "").trim(),
    full_name: (formData.get("full_name") || "").trim(),
    family: (formData.get("family") || "").trim(),
    uniprot_id: (formData.get("uniprot_id") || "").trim(),
    pdb_id: (formData.get("pdb_id") || "").trim(),
    length_aa: (formData.get("length_aa") || "").trim(),
    molecular_weight_kda: (formData.get("molecular_weight_kda") || "").trim(),
    structure_type: (formData.get("structure_type") || "").trim(),
    disorder_level: (formData.get("disorder_level") || "").trim(),
    localization: (formData.get("localization") || "").trim(),
    log2_fc: (formData.get("log2_fc") || "").trim(),
    adj_p_value: (formData.get("adj_p_value") || "").trim(),
    status: (formData.get("status") || "").trim(),
    active_conditions: (formData.get("active_conditions") || "").split(",").map(function (item) { return item.trim(); }).filter(Boolean),
    sequence: (formData.get("sequence") || "").trim().replace(/\s+/g, ""),
    description: (formData.get("description") || "").trim(),
  };
  ["length_aa", "molecular_weight_kda", "log2_fc", "adj_p_value"].forEach(function (field) {
    payload[field] = payload[field] === "" ? null : Number(payload[field]);
  });

  if (!payload.name) {
    setStatus(formStatus, "Name is required.", true);
    return;
  }

  addButton.disabled = true;
  setStatus(formStatus, "Saving...", false);
  try {
    const response = await fetch("/api/proteins/", {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-CSRFToken": csrfToken() },
      body: JSON.stringify(payload),
    });
    const data = await response.json().catch(function () { return {}; });
    if (!response.ok) throw new Error(data.error || "HTTP " + response.status);

    addForm.reset();
    setStatus(formStatus, 'Added "' + data.name + '".', false);
    await loadProteins();
  } catch (error) {
    setStatus(formStatus, "Add failed: " + error.message, true);
  } finally {
    addButton.disabled = false;
  }
});

// 3. RECHERCHE : relance l'appel API après une courte pause de frappe

searchInput.addEventListener("input", function () {
  clearTimeout(searchTimer);
  searchTimer = setTimeout(function () {
    currentQuery = searchInput.value.trim();
    loadProteins();
  }, 250);
});

// Changer de liste (publique / privée) recharge les protéines correspondantes.
visibilitySelect.addEventListener("change", loadProteins);

loadProteins();
