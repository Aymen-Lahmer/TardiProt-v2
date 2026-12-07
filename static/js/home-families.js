import { closePanels } from './main.js';
import { familySections, openDetails, renderMeta, renderSections } from './home-proteins.js';

const $ = (id) => document.getElementById(id);

// --- Famille de protéines (API Django) -------------------------------------

/** Une entrée par liste : le carrousel lit la publique, le panneau lit les deux. */
const familiesCache = new Map();

async function fetchFamilies(scope = 'public') {
  if (familiesCache.has(scope)) return familiesCache.get(scope);
  const response = await fetch(`/api/family/?scope=${scope}`);
  if (response.status === 403) {
    throw new Error('Private families are only available from this machine.');
  }
  if (!response.ok) throw new Error('The Django family API is unreachable.');
  const { family } = await response.json();
  // Le fichier mélange deux formes : une famille encapsulée sous `protein_family`, et des familles à plat.
  // `visibility` vient de la liste interrogée, pas du fichier : chaque carte sait d'où elle vient.
  const records = family.map((entry) => ({ ...(entry.protein_family ?? entry), visibility: scope }));
  familiesCache.set(scope, records);
  return records;
}

// --- Liste des familles (panneau Public / Private) -------------------------

// Évite qu'une réponse lente écrase la liste demandée entre-temps.
let familyListRequest = 0;

/** Ignore la réponse d'une liste de familles déjà remplacée (panneau passé aux protéines). */
export function cancelFamilyList() {
  familyListRequest += 1;
}

function openFamilyDetails(info) {
  const mechanism = info.mechanism || {};
  openDetails({
    kind: 'Protein family',
    title: `${info.acronym} — ${info.full_name}`,
    description: info.main_function,
    meta: [
      ['Origin', info.source_organism],
      ['Species', (info.studied_species || []).join(', ')],
      ['Mechanism', mechanism.process],
    ],
    sections: familySections(info),
    link: null,
  });
}

/** Affiche les familles de la liste demandée, filtrées par `term` s'il est fourni. */
export async function showFamilyList(scope = 'public', term = '') {
  const request = ++familyListRequest;
  const container = $('protein-results');
  const note = $('proteins-note');
  const needle = term.trim().toLowerCase();
  container.replaceChildren();
  note.textContent = 'Loading families from the Django API…';

  try {
    const families = await fetchFamilies(scope);
    if (request !== familyListRequest) return;

    const results = needle
      ? families.filter((info) =>
          [info.acronym, info.full_name, info.main_function]
            .some((value) => (value || '').toLowerCase().includes(needle)),
        )
      : families;

    if (!results.length) {
      note.textContent = needle
        ? `No ${scope} family matches this name.`
        : `No ${scope} family in this list yet.`;
      return;
    }

    note.textContent = `${results.length} ${scope} ${results.length > 1 ? 'families' : 'family'} from the Django API.`;

    for (const info of results) {
      const button = document.createElement('button');
      button.type = 'button';

      const copy = document.createElement('span');
      copy.className = 'result-copy';

      const name = document.createElement('span');
      name.textContent = info.acronym;

      const description = document.createElement('span');
      description.className = 'description';
      description.textContent = info.full_name || '';

      copy.append(name, description);

      const hint = document.createElement('span');
      hint.className = 'hint';
      hint.textContent = (info.studied_species || [])[0] || '';

      button.append(copy, hint);
      button.addEventListener('click', () => openFamilyDetails(info));
      container.append(button);
    }
  } catch (error) {
    if (request !== familyListRequest) return;
    note.textContent = error.message;
  }
}

// --- Carrousel des familles ------------------------------------------------

let activeFamilyIndex = 0;
let familyFocusLock = 0;
let familyCoverTrigger = null;

/** Centre la pochette `index` ; les autres s'écartent en éventail. */
function focusFamilyCover(index, force = false) {
  const cards = [...$('family-deck-cards').children];
  if (!cards.length) return;

  const next = Math.min(cards.length - 1, Math.max(0, index));
  if (!force && next === activeFamilyIndex) return;

  activeFamilyIndex = next;
  // Les cartes bougent sous le curseur : on ignore le survol pendant le glissement.
  familyFocusLock = performance.now() + 480;

  cards.forEach((card, i) => {
    card.dataset.offset = String(Math.max(-3, Math.min(3, i - next)));
    card.setAttribute('aria-current', i === next ? 'true' : 'false');
    card.tabIndex = i === next ? 0 : -1;
  });
}

/** Déplie la pochette en grand format, sans quitter la scène 3D. */
export function openFamilyCover(info) {
  const mechanism = info.mechanism || {};
  familyCoverTrigger = document.activeElement;

  closePanels();
  const visibility = info.visibility === 'private' ? 'private' : 'public';
  const badge = $('family-expanded-visibility');
  badge.textContent = visibility === 'private' ? 'Private' : 'Public';
  badge.dataset.scope = visibility;
  badge.hidden = false;
  $('family-expanded-title').textContent = `${info.acronym} — ${info.full_name}`;
  $('family-expanded-description').textContent = info.main_function;
  renderMeta($('family-expanded-meta'), [
    ['Origin', info.source_organism],
    ['Species', (info.studied_species || []).join(', ')],
    ['Mechanism', mechanism.process],
  ]);
  renderSections($('family-expanded-body'), familySections(info));

  $('family-expanded').hidden = false;
  $('family-expanded-close').focus();
}

export function closeFamilyCover() {
  if ($('family-expanded').hidden) return;
  $('family-expanded').hidden = true;

  if (!$('family-deck').hidden && familyCoverTrigger instanceof HTMLElement) {
    familyCoverTrigger.focus();
  }
  familyCoverTrigger = null;
}

/**
 * Carrousel « cover flow » des familles, affiché dans la vue « Proteins ».
 * La pochette survolée glisse au centre ; un clic la déplie en grand format.
 */
export async function renderFamilyDeck() {
  const container = $('family-deck-cards');
  const note = $('family-deck-note');

  try {
    // Les deux listes : sans accès à la privée (403 hors machine locale), seule la publique reste.
    const [publicFamilies, privateFamilies] = await Promise.all([
      fetchFamilies('public'),
      fetchFamilies('private').catch(() => []),
    ]);
    const families = [...publicFamilies, ...privateFamilies];
    container.replaceChildren();

    families.forEach((info, index) => {
      const card = document.createElement('button');
      card.type = 'button';
      card.className = 'family-cover';
      card.dataset.offset = String(index);
      card.setAttribute('aria-label', `${info.acronym} — ${info.full_name}: open family card`);
      card.setAttribute('aria-current', index === 0 ? 'true' : 'false');

      const inner = document.createElement('span');
      inner.className = 'family-cover-inner';

      for (const [className, text] of [
        ['family-cover-acronym', info.acronym],
        ['family-cover-name', info.full_name],
        ['family-cover-summary', info.main_function],
        ['family-cover-species', (info.studied_species || []).join(' · ')],
      ]) {
        const element = document.createElement('span');
        element.className = className;
        element.textContent = text;
        inner.append(element);
      }

      const badge = document.createElement('span');
      badge.className = 'visibility-tag';
      badge.dataset.scope = info.visibility === 'private' ? 'private' : 'public';
      badge.textContent = info.visibility === 'private' ? 'Private' : 'Public';

      card.append(inner, badge);

      card.addEventListener('mouseenter', () => {
        if (performance.now() < familyFocusLock) return;
        focusFamilyCover(index);
      });
      card.addEventListener('focus', () => focusFamilyCover(index));
      card.addEventListener('click', () => openFamilyCover(info));
      card.addEventListener('keydown', (event) => {
        if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
        event.preventDefault();
        const target = activeFamilyIndex + (event.key === 'ArrowRight' ? 1 : -1);
        focusFamilyCover(target);
        container.children[activeFamilyIndex]?.focus();
      });

      container.append(card);
    });

    focusFamilyCover(0, true);
    note.hidden = true;
  } catch (error) {
    note.textContent = `${error.message} Start the site with “python manage.py runserver”.`;
  }
}

