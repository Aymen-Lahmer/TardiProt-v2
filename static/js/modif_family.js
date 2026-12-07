const addForm = document.getElementById("add-form");
const addButton = document.getElementById("add-button");
const formStatus = document.getElementById("form-status");
const familyList = document.getElementById("family-list");
const listStatus = document.getElementById("list-status");
const searchInput = document.getElementById("family-search");
const visibilitySelect = document.getElementById("visibility");

// Terme tapé dans la recherche (vide = toute la base)
let currentQuery = "";
// Dernière réponse de l'API : la recherche filtre cette liste sans rappeler le serveur.
let familiesCache = [];

function csrfToken() {
  const cookie = document.cookie.split("; ").find(function (part) { return part.startsWith("csrftoken="); });
  return cookie ? decodeURIComponent(cookie.slice("csrftoken=".length)) : "";
}

function setStatus(node, message, isError) {
  node.textContent = message || "";
  node.style.color = isError ? "#c2554f" : "";
}

// Texte d'un champ, ou "" si le champ n'existe pas.
function text(name) {
  const input = addForm.elements.namedItem(name);
  return input ? input.value.trim() : "";
}

// Une valeur par ligne (les virgules sont acceptées comme séparateur).
function lines(name) {
  return text(name).split(/[\n,]/).map(function (item) { return item.trim(); }).filter(Boolean);
}

// Le fichier mélange deux formes : une famille encapsulée sous `protein_family`, et des familles à plat.
function familyInfo(entry) {
  return entry.protein_family || entry;
}

// 0. LIGNES RÉPÉTABLES (caractéristiques et applications)

// Une famille peut décrire plusieurs caractéristiques et plusieurs applications :
// chaque ligne est un petit objet de family_protein.json.
const repeatedFields = {
  characteristics: {
    label: "characteristic",
    container: document.getElementById("characteristics-list"),
    fields: [
      { key: "property", label: "Property", tag: "input", placeholder: "e.g. Thermosoluble" },
      {
        key: "description",
        label: "Description",
        tag: "textarea",
        placeholder: "Remain soluble even after exposure to heat.",
      },
    ],
  },
  applications: {
    label: "application",
    container: document.getElementById("applications-list"),
    fields: [
      { key: "field", label: "Field", tag: "input", placeholder: "Biotechnology and preservation" },
      { key: "goal", label: "Goal", tag: "input", placeholder: "Heterologous expression" },
    ],
  },
};

function addRow(name) {
  const config = repeatedFields[name];

  const row = document.createElement("div");
  row.className = "repeat-row";
  row.dataset.repeat = name;

  const grid = document.createElement("div");
  grid.className = "form-row";

  config.fields.forEach(function (field) {
    const label = document.createElement("label");
    label.className = "field";

    const caption = document.createElement("span");
    caption.textContent = field.label;

    const control = document.createElement(field.tag === "textarea" ? "textarea" : "input");
    if (field.tag === "textarea") control.rows = 2;
    else {
      control.type = "text";
      control.autocomplete = "off";
    }
    control.dataset.key = field.key;
    control.placeholder = field.placeholder;

    label.append(caption, control);
    grid.appendChild(label);
  });

  const remove = document.createElement("button");
  remove.type = "button";
  remove.className = "repeat-remove";
  remove.textContent = "Remove " + config.label;
  remove.addEventListener("click", function () {
    row.remove();
    // On garde toujours une ligne vide pour pouvoir saisir la première valeur.
    if (!config.container.querySelector(".repeat-row")) addRow(name);
  });

  row.append(grid, remove);
  config.container.appendChild(row);
  return row;
}

// Valeurs de toutes les lignes, lignes vides ignorées.
function rows(name) {
  const container = repeatedFields[name].container;
  return Array.from(container.querySelectorAll(".repeat-row"))
    .map(function (row) {
      const entry = {};
      row.querySelectorAll("[data-key]").forEach(function (control) {
        entry[control.dataset.key] = control.value.trim();
      });
      return entry;
    })
    .filter(function (entry) {
      return Object.keys(entry).some(function (key) { return entry[key]; });
    });
}

// Repart d'une ligne vide par section.
function resetRows() {
  Object.keys(repeatedFields).forEach(function (name) {
    repeatedFields[name].container.replaceChildren();
    addRow(name);
  });
}

Object.keys(repeatedFields).forEach(function (name) { addRow(name); });

document.querySelectorAll("[data-add]").forEach(function (button) {
  button.addEventListener("click", function () {
    const row = addRow(button.dataset.add);
    const first = row.querySelector("[data-key]");
    if (first) first.focus();
  });
});

// 1. LISTE DES FAMILLES

async function loadFamilies() {
  listStatus.textContent = "Loading...";
  try {
    const response = await fetch("/api/family/?scope=" + encodeURIComponent(visibilitySelect.value));
    if (!response.ok) throw new Error("HTTP " + response.status);
    const data = await response.json();
    familiesCache = (data.family || []).map(familyInfo);
    renderList(familiesCache);
  } catch (error) {
    familyList.replaceChildren();
    listStatus.textContent = "Could not load families: " + error.message;
  }
}

function renderList(families) {
  familyList.replaceChildren();

  const term = currentQuery.toLowerCase();
  const matching = term
    ? families.filter(function (info) {
        return [info.acronym, info.full_name, info.main_function].some(function (value) {
          return String(value || "").toLowerCase().includes(term);
        });
      })
    : families;

  matching.forEach(function (info) {
    const item = document.createElement("li");

    const label = document.createElement("span");
    label.className = "protein-name";

    const name = document.createElement("span");
    name.textContent = info.acronym || "—";
    label.appendChild(name);

    const small = document.createElement("small");
    small.textContent = info.full_name || "—";
    label.appendChild(small);

    const button = document.createElement("button");
    button.type = "button";
    button.textContent = "Delete";
    button.addEventListener("click", function () {
      deleteFamily(info, button);
    });

    item.appendChild(label);
    item.appendChild(button);
    familyList.appendChild(item);
  });

  const count = matching.length + (matching.length === 1 ? " family" : " families");
  if (currentQuery) {
    listStatus.textContent = matching.length
      ? count + " matching \"" + currentQuery + "\"."
      : "No family matching \"" + currentQuery + "\".";
  } else {
    listStatus.textContent = matching.length
      ? count + " in the database."
      : "No family in the database yet.";
  }
}

async function deleteFamily(info, button) {
  if (!confirm("Delete the \"" + info.acronym + "\" family permanently?")) return;

  button.disabled = true;
  try {
    const response = await fetch("/api/family/delete/?acronym=" + encodeURIComponent(info.acronym)
      + "&visibility=" + encodeURIComponent(visibilitySelect.value), {
      method: "DELETE",
      headers: { "X-CSRFToken": csrfToken() },
    });
    const data = await response.json().catch(function () { return {}; });
    if (!response.ok) throw new Error(data.error || "HTTP " + response.status);
    setStatus(formStatus, "Deleted \"" + info.acronym + "\".", false);
    await loadFamilies();
  } catch (error) {
    button.disabled = false;
    setStatus(formStatus, "Delete failed: " + error.message, true);
  }
}

// 2. AJOUT D'UNE FAMILLE

addForm.addEventListener("submit", async function (event) {
  event.preventDefault();

  const mechanism = {
    process: text("mechanism_process"),
    example_proteins: lines("example_proteins"),
    protection_mode: text("protection_mode"),
    reversibility: text("reversibility"),
  };
  const payload = {
    visibility: visibilitySelect.value,
    acronym: text("acronym"),
    full_name: text("full_name"),
    source_organism: text("source_organism"),
    studied_species: lines("studied_species"),
    main_function: text("main_function"),
    characteristics: rows("characteristics"),
    mechanism: mechanism,
    applications: rows("applications"),
  };

  if (!payload.acronym) {
    setStatus(formStatus, "Acronym is required.", true);
    addForm.elements.namedItem("acronym").focus();
    return;
  }

  addButton.disabled = true;
  setStatus(formStatus, "Saving...", false);
  try {
    const response = await fetch("/api/family/", {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-CSRFToken": csrfToken() },
      body: JSON.stringify(payload),
    });
    const data = await response.json().catch(function () { return {}; });
    if (!response.ok) throw new Error(data.error || "HTTP " + response.status);

    addForm.reset();
    resetRows();
    setStatus(formStatus, "Added \"" + data.acronym + "\".", false);
    await loadFamilies();
  } catch (error) {
    setStatus(formStatus, "Add failed: " + error.message, true);
  } finally {
    addButton.disabled = false;
  }
});

// 3. RECHERCHE : filtrage local de la liste déjà chargée

searchInput.addEventListener("input", function () {
  currentQuery = searchInput.value.trim();
  renderList(familiesCache);
});

// Changer de liste (publique / privée) recharge les familles correspondantes.
visibilitySelect.addEventListener("change", loadFamilies);

loadFamilies();
