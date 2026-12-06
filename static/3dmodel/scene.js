/**
 * Scène Three.js du tardigrade.
 *
 * Ce module ne touche pas au HTML de l'interface : il expose un petit objet
 * (setModel, setTardigradeVisible, setView, setRotate, reset) que main.js pilote.
 */

import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';

const BACKGROUND = 0xf2f3f3;
const GROUND_COLOR = 0xd5d9dc;

const MODEL_HEIGHT = 3.2; // taille du modèle en unités de scène

/** Direction de caméra de chaque bouton de vue (¾, face, côté, dos). */
const VIEW_DIRECTIONS = {
  'three-quarter': new THREE.Vector3(-0.65, 0.25, 1).normalize(),
  front: new THREE.Vector3(-1, 0.05, 0).normalize(),
  back: new THREE.Vector3(1, 0.05, 0).normalize(),
  side: new THREE.Vector3(0, 0.05, 1).normalize(),
};

export function createTardigradeScene(host) {
  // --- Moteur de rendu ----------------------------------------------------
  let renderer;
  try {
    renderer = new THREE.WebGLRenderer({ antialias: true });
  } catch {
    throw new Error('Ce navigateur ne peut pas démarrer la vue 3D (WebGL indisponible).');
  }

  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
  renderer.setSize(host.clientWidth, host.clientHeight);
  renderer.setClearColor(BACKGROUND);
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.12;
  renderer.domElement.setAttribute(
    'aria-label',
    'Interactive tardigrade. Drag to orbit, scroll to zoom.',
  );
  host.appendChild(renderer.domElement);

  // --- Scène, caméra, contrôles ------------------------------------------
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(34, 1, 0.005, 100);
  camera.position.set(1.9, 1.4, 4.2);

  const controls = new OrbitControls(camera, renderer.domElement);
  controls.enableDamping = true;
  controls.dampingFactor = 0.085;
  controls.minDistance = 0.3;
  controls.maxDistance = 40;
  controls.maxPolarAngle = Math.PI * 0.96;
  controls.target.set(0, 0.55, 0);

  // --- Lumière et sol -----------------------------------------------------
  scene.add(new THREE.HemisphereLight(0xffffff, 0xa7acb2, 1.05));

  const keyLight = new THREE.DirectionalLight(0xfffaf4, 2.3);
  keyLight.position.set(-2, 4, 3);
  const rimLight = new THREE.DirectionalLight(0xe9f0ff, 1.8);
  rimLight.position.set(2, 2, -3);
  scene.add(keyLight, rimLight);

  const ground = new THREE.Mesh(
    new THREE.CircleGeometry(30, 96),
    new THREE.MeshStandardMaterial({ color: GROUND_COLOR, roughness: 1 }),
  );
  ground.rotation.x = -Math.PI / 2;
  ground.position.y = -0.019;
  scene.add(ground);

  // Le modèle est ajouté à ce groupe, qui porte l'échelle,
  // l'orientation et la position « posée sur le sol » du modèle complet.
  const group = new THREE.Group();
  scene.add(group);

  // Couche réservée aux futures protéines, encore vide.
  const proteinLayer = new THREE.Group();
  proteinLayer.visible = false;
  group.add(proteinLayer);

  // --- État ---------------------------------------------------------------
  let model = null;
  const fitTarget = new THREE.Vector3();
  let fitRadius = 1;
  let baseScale = 1;
  let tardigradeVisible = true;

  const api = {};

  // --- Cadrage ------------------------------------------------------------
  function fitDistance() {
    const verticalFov = THREE.MathUtils.degToRad(camera.fov);
    const horizontalFov = 2 * Math.atan(Math.tan(verticalFov / 2) * camera.aspect);
    return Math.max(
      fitRadius / Math.sin(verticalFov / 2),
      fitRadius / Math.sin(horizontalFov / 2),
    ) * 1.08;
  }

  function resize() {
    const width = host.clientWidth;
    const height = Math.max(host.clientHeight, 1);

    renderer.setPixelRatio(Math.min(window.devicePixelRatio, width < 768 ? 1.5 : 2));
    renderer.setSize(width, height);
    camera.aspect = width / height;
    camera.updateProjectionMatrix();

    if (!model) return;

    // On ne resserre jamais la caméra sous la distance qui cadre le modèle.
    const needed = fitDistance();
    const offset = camera.position.clone().sub(controls.target);
    if (offset.length() < needed) {
      camera.position.copy(controls.target).add(offset.setLength(needed));
    }
  }

  const observer = new ResizeObserver(resize);
  observer.observe(host);

  // --- Mise en place du modèle GLB ---------------------------------------
  function setModel(loadedModel) {
    model = loadedModel;
    model.visible = tardigradeVisible;
    group.add(model);

    // Compenser la rotation racine du GLB et conserver l'orientation précédente.
    const layDown = new THREE.Matrix4().set(
      0, 1, 0, 0,
      1, 0, 0, 0,
      0, 0, -1, 0,
      0, 0, 0, 1,
    );
    const quarterTurn = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), Math.PI / 2);
    group.quaternion.copy(quarterTurn).multiply(new THREE.Quaternion().setFromRotationMatrix(layDown)).multiply(quarterTurn);
    group.updateMatrixWorld(true);

    const bounds = new THREE.Box3().setFromObject(model);
    const size = bounds.getSize(new THREE.Vector3());
    baseScale = MODEL_HEIGHT / Math.max(size.x, size.y, size.z, 0.001);
    group.scale.setScalar(baseScale);
    group.updateMatrixWorld(true);

    const scaledBounds = new THREE.Box3().setFromObject(model);
    const center = scaledBounds.getCenter(new THREE.Vector3());
    group.position.set(-center.x, 0.002 - scaledBounds.min.y, -center.z);
    scaledBounds.translate(group.position);
    fitTarget.copy(scaledBounds.getCenter(new THREE.Vector3()));
    fitRadius = scaledBounds.getSize(new THREE.Vector3()).length() / 2;

    camera.aspect = host.clientWidth / Math.max(host.clientHeight, 1);
    camera.updateProjectionMatrix();
    controls.target.copy(fitTarget);
    api.setView('three-quarter');
    resize();
  }

  // --- Boucle d'animation -------------------------------------------------
  function animate() {
    requestAnimationFrame(animate);
    controls.update();
    renderer.render(scene, camera);
  }

  animate();

  // --- API utilisée par main.js ------------------------------------------
  api.setModel = setModel;

  api.setTardigradeVisible = (visible) => {
    tardigradeVisible = visible;
    if (model) model.visible = visible;
    proteinLayer.visible = !visible;
  };

  api.setView = (name) => {
    const direction = VIEW_DIRECTIONS[name] ?? VIEW_DIRECTIONS['three-quarter'];
    camera.position.copy(controls.target).addScaledVector(direction, fitDistance());
  };

  api.setRotate = (on) => {
    controls.autoRotate = on;
    controls.autoRotateSpeed = 1.2;
  };

  api.reset = () => {
    api.setTardigradeVisible(true);
    controls.autoRotate = false;
    api.setView('three-quarter');
  };

  return api;
}
