/**
 * Point d'entrée de l'interface.
 *
 * Rôle : relier index.html à la scène 3D (3dmodel/scene.js) et à l'API Django.
 * Aucun framework : on sélectionne les éléments et on écoute leurs événements.
 */

import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { createTardigradeScene } from '../3dmodel/scene.js';
import { cancelProteinSearch, closeDetails, showProteinList } from './home-proteins.js';
import {
  cancelFamilyList,
  closeFamilyCover,
  openFamilyCover,
  renderFamilyDeck,
  showFamilyList,
} from './home-families.js';

const $ = (id) => document.getElementById(id);

// La scène est créée tout de suite : elle affiche le fond et gère le survol
// pendant que les données arrivent. En cas d'échec WebGL, on affiche l'erreur.
let scene = null;
try {
  scene = createTardigradeScene($('scene'));
} catch (error) {
  showError(error.message);
}

// --- Panneaux --------------------------------------------------------------

/** Panneaux internes à la page (le menu de gauche ouvre d'autres pages). */
const PANEL_IDS = ['search-panel', 'about'];

/** Ferme tous les panneaux (et la fiche) sauf celui passé en argument. */
export function closePanels(except) {
  for (const id of PANEL_IDS) {
    if (id !== except) $(id).hidden = true;
  }
  closeDetails();
}

function openPanel(id) {
  closePanels(id);
  $(id).hidden = false;
}

function closePanel(id) {
  $(id).hidden = true;
}

// --- Catalogue : listes public / privé, protéines / familles ---------------

let listScope = 'public';
let listKind = 'proteins';
let listTimer = 0;

function setListKind(kind) {
  listKind = kind;
  for (const [id, value] of [['tab-proteins', 'proteins'], ['tab-families', 'families']]) {
    $(id).classList.toggle('active', value === kind);
    $(id).setAttribute('aria-pressed', String(value === kind));
  }
}

/** Charge le catalogue courant (liste + onglet) avec le filtre `term`. */
async function loadList(term) {
  setListKind(listKind);
  const label = listScope === 'private' ? 'Private' : 'Public';
  $('search-title').textContent = `${label} ${listKind === 'families' ? 'families' : 'proteins'}`;

  if (listKind === 'families') {
    cancelProteinSearch();
    await showFamilyList(listScope, term);
  } else {
    cancelFamilyList();
    await showProteinList(listScope, term);
  }
}

/** Boutons Public / Private : ouvre le panneau sur cette liste, catalogue courant. */
async function openScopePanel(scope) {
  listScope = scope;
  clearTimeout(listTimer);
  openPanel('search-panel');

  const input = $('protein-search');
  input.value = '';
  await loadList('');
  input.focus();
  input.select();
}

/** Onglets Proteins / Families : change de catalogue en gardant la liste choisie. */
async function switchListKind(kind) {
  if (kind === listKind) return;
  clearTimeout(listTimer);
  openPanel('search-panel');
  setListKind(kind);

  const input = $('protein-search');
  input.value = '';
  await loadList('');
  input.focus();
}

const closeSearch = () => closePanel('search-panel');

// --- Contrôles 3D ----------------------------------------------------------

function setActiveView(view) {
  document.querySelectorAll('[data-view]').forEach((button) => {
    const active = button.dataset.view === view;
    button.classList.toggle('active', active);
    button.setAttribute('aria-pressed', String(active));
  });
}

function setRotate(on) {
  scene?.setRotate(on);
  const button = $('rotate-toggle');
  button.classList.toggle('active', on);
  button.setAttribute('aria-pressed', String(on));
  button.textContent = on ? '⏸' : '⟳';
}

function setTardigradeVisible(visible) {
  $('model-toggle').setAttribute('aria-checked', String(visible));
  scene?.setTardigradeVisible(visible);
  // Les familles ne sont visibles qu'en vue « Proteins ».
  $('family-deck').hidden = visible;
  if (visible) closeFamilyCover();
}

function resetStudio() {
  setTardigradeVisible(true);
  setActiveView('three-quarter');
  setRotate(false);
  scene?.reset();
  closePanels();
}

// --- Événements ------------------------------------------------------------

$('public-toggle').addEventListener('click', () => openScopePanel('public'));
$('private-toggle').addEventListener('click', () => openScopePanel('private'));
$('search-close').addEventListener('click', closeSearch);
$('tab-proteins').addEventListener('click', () => switchListKind('proteins'));
$('tab-families').addEventListener('click', () => switchListKind('families'));

$('protein-search').addEventListener('input', (event) => {
  const term = event.target.value;
  clearTimeout(listTimer);
  listTimer = setTimeout(() => loadList(term), 250);
});

$('model-toggle').addEventListener('click', () => {
  setTardigradeVisible($('model-toggle').getAttribute('aria-checked') !== 'true');
});

document.querySelectorAll('[data-view]').forEach((button) => {
  button.addEventListener('click', () => {
    scene?.setView(button.dataset.view);
    setActiveView(button.dataset.view);
    setRotate(false);
  });
});

$('rotate-toggle').addEventListener('click', () => {
  setRotate($('rotate-toggle').getAttribute('aria-pressed') !== 'true');
});

$('reset-view').addEventListener('click', resetStudio);
$('detail-close').addEventListener('click', closeDetails);
$('family-expanded-close').addEventListener('click', closeFamilyCover);
$('family-expanded').addEventListener('click', (event) => {
  if (event.target === $('family-expanded')) closeFamilyCover();
});

$('about-toggle').addEventListener('click', () => {
  if ($('about').hidden) openPanel('about');
  else closePanel('about');
});
$('about-close').addEventListener('click', () => closePanel('about'));

$('error-reload').addEventListener('click', () => location.reload());

document.addEventListener('keydown', (event) => {
  const typing = event.target instanceof HTMLInputElement || event.target instanceof HTMLTextAreaElement;

  if (event.key === '/' && !typing) {
    event.preventDefault();
    openScopePanel('public');
  }

  if (event.key === '*' && !typing) {
    event.preventDefault();
    openScopePanel('private');
  }

  if (event.key === 'Escape') {
    closePanels();
    closeFamilyCover();
  }
});

// --- Démarrage -------------------------------------------------------------

async function boot() {
  try {
    if (!scene) return;
    $('loading-detail').textContent = 'Loading the 3D model…';
    const gltf = await new GLTFLoader().loadAsync('/static/3dmodel/water_bear.glb');
    scene.setModel(gltf.scene);

    $('loading').hidden = true;
  } catch (error) {
    showError(error.message);
  }
}

function showError(message) {
  $('loading').hidden = true;
  $('error-message').textContent = message;
  $('error').hidden = false;
}

boot();
renderFamilyDeck();
