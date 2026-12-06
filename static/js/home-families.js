import { closePanels } from './main.js';
import { familySections, openDetails, renderMeta, renderSections } from './home-proteins.js';

const $ = (id) => document.getElementById(id);

// --- Famille de protéines (API Django) -------------------------------------

/** Charge les familles une seule fois : la liste et les cartes partagent la même réponse. */
let familiesCache = null;

async function fetchFamilies() {
  if (familiesCache) return familiesCache;
  const response = await fetch('/api/family/');
  if (!response.ok) throw new Error('The Django family API is unreachable.');
  const { family } = await response.json();
  // Le fichier mélange deux formes : une famille encapsulée sous `protein_family`, et des familles à plat.
  familiesCache = family.map((entry) => entry.protein_family ?? entry);
  return familiesCache;
}

/** Liste les familles dans le panneau de recherche ; un clic ouvre la fiche. */
export async function showFamilies() {
  closePanels('search-panel');
  $('search-panel').hidden = false;
  const container = $('protein-results');
  const note = $('proteins-note');
  container.replaceChildren();
  note.textContent = 'Loading families from the Django API…';

  try {
    const families = await fetchFamilies();

    note.textContent = `${families.length} protein families from the Django API.`;
    for (const info of families) {
      const button = document.createElement('button');
      button.type = 'button';

      const name = document.createElement('span');
      name.textContent = info.acronym;

      const description = document.createElement('span');
      description.className = 'description';
      description.textContent = info.full_name;

      const copy = document.createElement('span');
      copy.className = 'result-copy';
      copy.append(name, description);

      button.append(copy);
      button.addEventListener('click', () => showFamilyDetails(info));
      container.append(button);
    }
  } catch (error) {
    note.textContent = `${error.message} Start the site with “python manage.py runserver”.`;
  }
}

function showFamilyDetails(info) {
  const mechanism = info.mechanism || {};

  openDetails({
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
    const families = await fetchFamilies();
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

      card.append(inner);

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

