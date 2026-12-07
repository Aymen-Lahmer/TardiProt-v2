import { closePanels } from './main.js';

const $ = (id) => document.getElementById(id);
const state = {
  proteinAbort: null,
  // Liste affichée par le panneau : 'public' ou 'private'.
  scope: 'public',
};

// --- Protéines (API Django) ------------------------------------------------

export function setProteinScope(scope) {
  state.scope = scope === 'private' ? 'private' : 'public';
}

/** Annule la requête en cours (quand le panneau passe aux familles). */
export function cancelProteinSearch() {
  state.proteinAbort?.abort();
}

/** Charge la liste demandée (publique ou privée), filtrée par `term` s'il est fourni. */
export async function showProteinList(scope, term = '') {
  setProteinScope(scope);
  state.proteinAbort?.abort();
  await searchProteins(term.trim());
}

async function searchProteins(term) {
  const controller = new AbortController();
  state.proteinAbort = controller;
  const scope = state.scope;

  try {
    const params = new URLSearchParams({ scope });
    if (term) params.set('q', term);
    const response = await fetch(`/api/proteins/?${params}`, {
      signal: controller.signal,
    });
    if (response.status === 403) {
      throw new Error('Private proteins are only available from this machine.');
    }
    if (!response.ok) throw new Error('The Django protein API is unreachable.');
    const data = await response.json();
    renderProteins(data.results, term);
  } catch (error) {
    if (error.name === 'AbortError') return;
    renderProteins([], term, error.message);
  }
}

function renderProteins(results, term, errorMessage) {
  const container = $('protein-results');
  const note = $('proteins-note');
  container.replaceChildren();

  if (errorMessage) {
    note.textContent = errorMessage;
    return;
  }

  const scope = state.scope === 'private' ? 'private' : 'public';

  if (!results.length) {
    note.textContent = term
      ? `No ${scope} protein matches this name.`
      : `No ${scope} protein in this list yet.`;
    return;
  }

  note.textContent = `${results.length} ${scope} protein${results.length > 1 ? 's' : ''} from the Django API.`;

  for (const protein of results) {
    const button = document.createElement('button');
    button.type = 'button';

    const name = document.createElement('span');
    name.textContent = protein.name;

    const description = document.createElement('span');
    description.className = 'description';
    description.textContent = protein.description || '';

    const copy = document.createElement('span');
    copy.className = 'result-copy';
    copy.append(name);
    if (description.textContent) copy.append(description);

    const hint = document.createElement('span');
    hint.className = 'hint';
    hint.textContent = protein.uniprot_id || '';

    button.append(copy, hint);
    button.addEventListener('click', () => showProtein(protein));
    container.append(button);
  }
}

// --- Fiches ----------------------------------------------------------------

export function openDetails({ kind, title, description, meta, sections = [], link }) {
  closePanels();

  $('detail-kind').textContent = kind;
  $('detail-title').textContent = title;
  $('detail-description').textContent = description;

  renderMeta($('detail-meta'), meta);
  renderSections($('detail-sections'), sections);

  const linkElement = $('detail-link');
  if (link) {
    linkElement.href = link.href;
    linkElement.textContent = link.label;
    linkElement.hidden = false;
  } else {
    linkElement.hidden = true;
  }

  $('details').hidden = false;
}

export function closeDetails() {
  $('details').hidden = true;
}

export function renderMeta(host, meta) {
  host.replaceChildren();
  for (const [term, value] of meta) {
    const group = document.createElement('div');
    const dt = document.createElement('dt');
    const dd = document.createElement('dd');
    dt.textContent = term;
    dd.textContent = value;
    group.append(dt, dd);
    host.append(group);
  }
}

/** Sections structurées : liste de { title, entries: [[term, text], …] }. */
export function renderSections(host, sections) {
  host.replaceChildren();
  for (const section of sections) {
    const block = document.createElement('section');
    block.className = 'detail-section';

    const heading = document.createElement('h3');
    heading.textContent = section.title;

    const list = document.createElement('ul');
    for (const [term, text] of section.entries) {
      const item = document.createElement('li');
      if (term) {
        const label = document.createElement('strong');
        label.textContent = term;
        item.append(label);
        if (text) item.append(`: ${text}`);
      } else {
        item.textContent = text;
      }
      list.append(item);
    }

    block.append(heading, list);
    host.append(block);
  }
  host.hidden = sections.length === 0;
}

function showProtein(protein) {
  openDetails({
    title: protein.name,
    description: protein.description,
    meta: [
      ['UniProt', protein.uniprot_id || '—'],
      ['Weight', protein.molecular_weight_kda ? `${Math.round(protein.molecular_weight_kda)} kDa` : '—'],
    ],
    link: protein.uniprot_id
      ? { href: `https://www.uniprot.org/uniprotkb/${protein.uniprot_id}`, label: 'UniProt entry' }
      : null,
  });
}

export function familySections(info) {
  const mechanism = info.mechanism || {};
  const sections = [];

  if (info.characteristics?.length) {
    sections.push({
      title: 'Characteristics',
      entries: info.characteristics.map((item) => [item.property, item.description]),
    });
  }

  const mechanismEntries = [];
  if (mechanism.protection_mode) mechanismEntries.push(['Protection', mechanism.protection_mode]);
  if (mechanism.reversibility) mechanismEntries.push(['Reversibility', mechanism.reversibility]);
  if (mechanism.example_proteins?.length) {
    mechanismEntries.push(['Example proteins', mechanism.example_proteins.join(', ')]);
  }
  if (mechanismEntries.length) {
    sections.push({ title: 'Mechanism details', entries: mechanismEntries });
  }

  if (info.applications?.length) {
    sections.push({
      title: 'Applications & research',
      entries: info.applications.map((item) => [item.field, item.goal]),
    });
  }

  return sections;
}

