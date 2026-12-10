import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import {
  buildLen,
  buildLuka,
  buildMiku,
  buildNeru,
  buildRin,
  buildTeto,
  createInstancedCharacterBatch
} from './chibi/buildChibi.js';
import {
  buildRoyalCape,
  buildRoyalCrown,
  getCrownOffsetForCharacter
} from './chibi/royalAccessories.js';
import {
  STACK_ROSTER,
  dayToStackHeight,
  getMonthSpans,
  getRecentDays,
  getRoyalTier,
  getShuffledRosterForDay,
  loadContributionWeeks,
  parseISODate,
  pickCharacterForSlot
} from './data/contributions.js';

const params = new URLSearchParams(window.location.search);
let currentMode = params.get('mode') === 'trio' ? 'trio' : 'graph';
let currentPattern = params.get('pattern') === 'byLevel' ? 'byLevel' : 'layered';
const recentDaysCount = Math.max(7, Math.min(28, parseInt(params.get('days') || '14', 10) || 14));
const demoRoyal = params.get('demoRoyal') === '1';
const isCapture = params.get('capture') === '1';
const wantsOpaqueBg = params.get('bg') === 'dark';
const dprParam = parseFloat(params.get('dpr') || '');
const capturePixelRatio = Number.isFinite(dprParam) && dprParam > 0 ? Math.min(dprParam, 3) : 2;
const LOOP_DURATION_SEC = 2.4;

if (!isCapture || wantsOpaqueBg) {
  document.body.classList.add('preview-bg');
}

const hud = document.getElementById('hud');
if (isCapture && hud) {
  hud.classList.add('hidden');
}

const container = document.getElementById('app');
const renderer = new THREE.WebGLRenderer({
  antialias: true,
  alpha: true,
  preserveDrawingBuffer: true
});
renderer.setPixelRatio(isCapture ? capturePixelRatio : Math.min(window.devicePixelRatio, 2));
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.06;
renderer.outputColorSpace = THREE.SRGBColorSpace;
container.appendChild(renderer.domElement);

const scene = new THREE.Scene();

/**
 * Procedural soft Fortnite/Unreal-style studio light-box environment.
 * Replaces harsh overhead rectangular white panels with broad, silky diffused softboxes
 * and cool luminous rim strips for smooth satin hair & plush matte vinyl reflections.
 */
function createSoftStudioEnvironment(glRenderer) {
  const envScene = new THREE.Scene();

  // Soft vertical studio dome gradient (cool slate sky -> muted plum-navy bounce floor)
  const domeGeo = new THREE.SphereGeometry(40, 32, 20);
  const pos = domeGeo.attributes.position;
  const colors = new Float32Array(pos.count * 3);
  const cTop = new THREE.Color('#4a5473');
  const cMid = new THREE.Color('#272d44');
  const cBot = new THREE.Color('#181626');
  const tmp = new THREE.Color();
  for (let i = 0; i < pos.count; i++) {
    const ny = pos.getY(i) / 40;
    if (ny >= 0) {
      tmp.copy(cMid).lerp(cTop, Math.pow(ny, 0.75));
    } else {
      tmp.copy(cMid).lerp(cBot, Math.pow(-ny, 0.7));
    }
    colors[i * 3] = tmp.r;
    colors[i * 3 + 1] = tmp.g;
    colors[i * 3 + 2] = tmp.b;
  }
  domeGeo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  const domeMat = new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.BackSide });
  envScene.add(new THREE.Mesh(domeGeo, domeMat));

  // Broad warm-white diffused softbox (upper-left-front, matching Fortnite Miku sprite key)
  const keyPanel = new THREE.Mesh(
    new THREE.PlaneGeometry(18, 16),
    new THREE.MeshBasicMaterial({ color: new THREE.Color('#fff8f0').multiplyScalar(2.4), side: THREE.DoubleSide })
  );
  keyPanel.position.set(-16, 15, 13);
  keyPanel.lookAt(0, 0, 0);
  envScene.add(keyPanel);

  // Subtle cool fill card on the right (keeps shadow side velvety & dimensional, never flat)
  const fillPanel = new THREE.Mesh(
    new THREE.PlaneGeometry(16, 14),
    new THREE.MeshBasicMaterial({ color: new THREE.Color('#7ca8dc').multiplyScalar(0.52), side: THREE.DoubleSide })
  );
  fillPanel.position.set(18, 6, 10);
  fillPanel.lookAt(0, 0, 0);
  envScene.add(fillPanel);

  // Luminous cool-aqua vertical rim strips behind both sides for crisp hair & headphone edges
  const rimRight = new THREE.Mesh(
    new THREE.PlaneGeometry(10, 22),
    new THREE.MeshBasicMaterial({ color: new THREE.Color('#ccf6ff').multiplyScalar(2.6), side: THREE.DoubleSide })
  );
  rimRight.position.set(15, 10, -15);
  rimRight.lookAt(0, 0, 0);
  envScene.add(rimRight);

  const rimLeft = new THREE.Mesh(
    new THREE.PlaneGeometry(10, 20),
    new THREE.MeshBasicMaterial({ color: new THREE.Color('#dfd6ff').multiplyScalar(1.6), side: THREE.DoubleSide })
  );
  rimLeft.position.set(-16, 11, -15);
  rimLeft.lookAt(0, 0, 0);
  envScene.add(rimLeft);

  const pmremGenerator = new THREE.PMREMGenerator(glRenderer);
  const envRT = pmremGenerator.fromScene(envScene, 0.06);
  pmremGenerator.dispose();
  domeGeo.dispose();
  domeMat.dispose();
  return envRT.texture;
}

scene.environment = createSoftStudioEnvironment(renderer);
scene.environmentIntensity = 0.56;

const perspectiveCamera = new THREE.PerspectiveCamera(
  28,
  window.innerWidth / window.innerHeight,
  0.1,
  400
);
const orthoCamera = new THREE.OrthographicCamera(-10, 10, 10, -10, 1, 300);
let activeCamera = perspectiveCamera;

const controls = new OrbitControls(activeCamera, renderer.domElement);
controls.enableDamping = true;
controls.dampingFactor = 0.08;

let graphFrameState = null;

let keyLight;
let rimRightLight;
let rimLeftLight;

// Soft Unreal/Fortnite-style studio lighting: clear upper-left key, cool shadowed side, crisp rims
function setupLighting() {
  const hemi = new THREE.HemisphereLight('#fff7f2', '#26243d', 0.48);
  scene.add(hemi);

  keyLight = new THREE.DirectionalLight('#fff7ee', 2.48);
  keyLight.position.set(-14, 24, 20);
  keyLight.castShadow = true;
  keyLight.shadow.mapSize.width = 2048;
  keyLight.shadow.mapSize.height = 2048;
  keyLight.shadow.radius = 3.2;
  keyLight.shadow.bias = -0.00035;
  keyLight.shadow.normalBias = 0.014;
  scene.add(keyLight);
  scene.add(keyLight.target);

  // Subtle cool fill from front-right so shadow side stays velvety and dimensional like Fortnite
  const fillLight = new THREE.DirectionalLight('#a8ccf2', 0.30);
  fillLight.position.set(22, 9, 16);
  scene.add(fillLight);

  // Luminous Fortnite-style Fresnel rim lights carving out twintails, drills, and plush silhouette
  rimRightLight = new THREE.DirectionalLight('#ccf0ff', 1.25);
  rimRightLight.position.set(16, 18, -22);
  scene.add(rimRightLight);

  rimLeftLight = new THREE.DirectionalLight('#e2dcff', 0.72);
  rimLeftLight.position.set(-18, 16, -20);
  scene.add(rimLeftLight);
}

function configureShadowsForMode(mode) {
  if (!keyLight) return;
  if (mode === 'trio') {
    // Tight hero frustum angled upper-left-front so face, vest & bangs get rich directional modeling
    keyLight.position.set(-14.5, 16.5, 11.5);
    keyLight.target.position.set(0.4, 1.8, 0.0);
    keyLight.shadow.camera.near = 2;
    keyLight.shadow.camera.far = 48;
    const ext = 7.9;
    keyLight.shadow.camera.left = -ext;
    keyLight.shadow.camera.right = ext;
    keyLight.shadow.camera.top = ext;
    keyLight.shadow.camera.bottom = -ext;
    keyLight.shadow.bias = -0.00025;
    keyLight.shadow.normalBias = 0.012;
  } else {
    // Hero upper-left-front studio key light matching Trio Showcase modeling
    keyLight.position.set(-18, 22, 16);
    keyLight.target.position.set(0, 2.8, 0);
    keyLight.shadow.camera.near = 2;
    keyLight.shadow.camera.far = 90;
    const ext = 16;
    keyLight.shadow.camera.left = -ext;
    keyLight.shadow.camera.right = ext;
    keyLight.shadow.camera.top = ext;
    keyLight.shadow.camera.bottom = -ext;
    keyLight.shadow.bias = -0.00025;
    keyLight.shadow.normalBias = 0.012;
  }
  keyLight.target.updateMatrixWorld();
  keyLight.shadow.camera.updateProjectionMatrix();
}

/**
 * Tightly fits the directional shadow frustum around the elongated 53-week board
 * so shadow texels are concentrated on the chibis instead of empty space.
 */
function fitGraphShadowFrustum(corners) {
  if (!keyLight) return;
  keyLight.updateMatrixWorld(true);
  keyLight.target.updateMatrixWorld(true);
  const sc = keyLight.shadow.camera;
  sc.position.copy(keyLight.position);
  sc.lookAt(keyLight.target.position);
  sc.updateMatrixWorld(true);

  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  let minZ = Infinity;
  let maxZ = -Infinity;
  const p = new THREE.Vector3();

  for (const c of corners) {
    p.copy(c).applyMatrix4(sc.matrixWorldInverse);
    if (p.x < minX) minX = p.x;
    if (p.x > maxX) maxX = p.x;
    if (p.y < minY) minY = p.y;
    if (p.y > maxY) maxY = p.y;
    if (p.z < minZ) minZ = p.z;
    if (p.z > maxZ) maxZ = p.z;
  }

  sc.left = minX - 2.0;
  sc.right = maxX + 2.0;
  sc.top = maxY + 2.0;
  sc.bottom = minY - 2.0;
  sc.near = Math.max(1, -maxZ - 4.0);
  sc.far = -minZ + 6.0;
  sc.updateProjectionMatrix();
}

/**
 * Fits the orthographic camera symmetrically to the fixed 53-week graph bounding box.
 */
function applyGraphOrthoFrustum(aspect) {
  if (!graphFrameState) return;
  const { spanX, spanY } = graphFrameState;
  let halfW;
  let halfH;
  if (spanX / spanY > aspect) {
    halfW = spanX * 0.5;
    halfH = halfW / aspect;
  } else {
    halfH = spanY * 0.5;
    halfW = halfH * aspect;
  }
  orthoCamera.left = -halfW;
  orthoCamera.right = halfW;
  orthoCamera.top = halfH;
  orthoCamera.bottom = -halfH;
  orthoCamera.updateProjectionMatrix();
}

setupLighting();

// Build shared character & royal accessory templates once
const templates = {
  neru: buildNeru(),
  rin: buildRin(),
  len: buildLen(),
  teto: buildTeto(),
  luka: buildLuka(),
  miku: buildMiku()
};
const royalCrownTemplate = buildRoyalCrown();
const royalCapeTemplate = buildRoyalCape();

let activeContent = null;
let activeAnimator = null;
let cachedWeeks = null;

function resetRimLights() {
  if (rimRightLight) rimRightLight.intensity = 1.25;
  if (rimLeftLight) rimLeftLight.intensity = 0.72;
}

function clearActiveContent() {
  activeAnimator = null;
  resetRimLights();
  if (!activeContent) return;
  scene.remove(activeContent);
  activeContent = null;
}

/**
 * Deterministic small angle jitter per cell so stacked toys look lively rather than robotic.
 */
function cellJitter(week, day, slot) {
  const n = Math.sin(week * 12.9898 + day * 78.233 + slot * 37.719) * 43758.5453;
  return (n - Math.floor(n)) * 2 - 1;
}

/**
 * Deterministic pseudo-random number in [0, 1) for staggering per-chibi micro-animations.
 */
function hash01(a, b, salt = 0) {
  const n = Math.sin(a * 127.1 + b * 311.7 + salt * 74.7) * 43758.5453123;
  return n - Math.floor(n);
}

/**
 * C1-smooth periodic bell pulse in [0, 1], wrapping seamlessly across progress 0 <-> 1.
 */
function periodicPulse(progress, center, halfWidth) {
  let d = Math.abs(progress - center);
  if (d > 0.5) d = 1 - d;
  if (d >= halfWidth) return 0;
  return 0.5 * (1 + Math.cos((d / halfWidth) * Math.PI));
}

/**
 * Returns normalized phase [0, 1) inside a wrapped periodic action window, or -1 if outside.
 */
function periodicWindowPhase(progress, start, duration) {
  let rel = progress - start;
  if (rel < 0) rel += 1;
  if (rel >= duration) return -1;
  return rel / duration;
}

const CHAR_MOTION_PROFILES = {
  miku: {
    bounceAmp: 0.017,
    swayAmp: 0.015,
    turnAmp: 0.055,
    armIdleAmp: 0.11,
    hairAmp: 0.13,
    accentAmp: 0.0
  },
  teto: {
    bounceAmp: 0.021,
    swayAmp: 0.017,
    turnAmp: 0.062,
    armIdleAmp: 0.13,
    hairAmp: 0.14,
    accentAmp: 0.18
  },
  neru: {
    bounceAmp: 0.012,
    swayAmp: 0.011,
    turnAmp: 0.048,
    armIdleAmp: 0.07,
    hairAmp: 0.10,
    accentAmp: 0.0
  },
  rin: {
    bounceAmp: 0.022,
    swayAmp: 0.018,
    turnAmp: 0.064,
    armIdleAmp: 0.14,
    hairAmp: 0.15,
    accentAmp: 0.0
  },
  len: {
    bounceAmp: 0.017,
    swayAmp: 0.015,
    turnAmp: 0.058,
    armIdleAmp: 0.12,
    hairAmp: 0.16,
    accentAmp: 0.11
  },
  luka: {
    bounceAmp: 0.011,
    swayAmp: 0.012,
    turnAmp: 0.042,
    armIdleAmp: 0.08,
    hairAmp: 0.045,
    accentAmp: 0.0
  }
};

function createEmptyAnimParts() {
  return {
    eyeL: { sy: 1 },
    eyeR: { sy: 1 },
    armL: { rx: 0, ry: 0, rz: 0 },
    armR: { rx: 0, ry: 0, rz: 0 },
    legL: { rx: 0, ry: 0, rz: 0 },
    legR: { rx: 0, ry: 0, rz: 0 },
    hairL: { rx: 0, ry: 0, rz: 0 },
    hairR: { rx: 0, ry: 0, rz: 0 },
    accentTop: { rx: 0, ry: 0, rz: 0 }
  };
}

function resetAnimParts(parts) {
  parts.eyeL.sy = 1;
  parts.eyeR.sy = 1;
  parts.armL.rx = 0; parts.armL.ry = 0; parts.armL.rz = 0;
  parts.armR.rx = 0; parts.armR.ry = 0; parts.armR.rz = 0;
  parts.legL.rx = 0; parts.legL.ry = 0; parts.legL.rz = 0;
  parts.legR.rx = 0; parts.legR.ry = 0; parts.legR.rz = 0;
  parts.hairL.rx = 0; parts.hairL.ry = 0; parts.hairL.rz = 0;
  parts.hairR.rx = 0; parts.hairR.ry = 0; parts.hairR.rz = 0;
  parts.accentTop.rx = 0; parts.accentTop.ry = 0; parts.accentTop.rz = 0;
}

const TOP_ACTION_DURATIONS = {
  hop: 0.26,
  balance: 0.28,
  banzai: 0.26,
  march: 0.28,
  elegantBow: 0.28,
  tsunPhone: 0.28
};

function pickTopAction(charKey, colIdx, stackH, usedActions) {
  if (charKey === 'luka' && !usedActions.has('elegantBow')) {
    return 'elegantBow';
  }
  if (charKey === 'neru') {
    if (!usedActions.has('tsunPhone')) return 'tsunPhone';
    if (stackH >= 3 && !usedActions.has('balance')) return 'balance';
  }

  const pool =
    stackH >= 3
      ? ['balance', 'banzai', 'hop', 'march']
      : ['banzai', 'hop', 'march'];
  const startIdx = (colIdx + Math.floor(hash01(colIdx, stackH, 21) * pool.length)) % pool.length;
  for (let offset = 0; offset < pool.length; offset++) {
    const candidate = pool[(startIdx + offset) % pool.length];
    if (!usedActions.has(candidate)) return candidate;
  }
  return pool[startIdx];
}

/**
 * Selects a sparse subset of top-of-stack chibis (up to 3 across the shelf) and spaces
 * their spotlight actions evenly across the loop with calm pauses between triggers.
 */
function assignSpotlightTopSchedule(animatedColumns) {
  const n = animatedColumns.length;
  if (n === 0) return;

  const targetCount = Math.min(n, 3);
  const selectedCols = [];
  const usedChars = new Set();

  for (let bucket = 0; bucket < targetCount; bucket++) {
    const start = Math.floor((bucket * n) / targetCount);
    const end = Math.max(start + 1, Math.floor(((bucket + 1) * n) / targetCount));
    let bestCol = animatedColumns[start];
    let bestScore = -Infinity;

    for (let idx = start; idx < end; idx++) {
      const col = animatedColumns[idx];
      const topSlot = col.slots[col.slots.length - 1];
      const charBonus = usedChars.has(topSlot.animCfg.charKey) ? 0 : 3;
      const heightBonus = col.slots.length * 0.45;
      const jitter = hash01(col.colIdx, col.slots.length, 31);
      const score = charBonus + heightBonus + jitter;
      if (score > bestScore) {
        bestScore = score;
        bestCol = col;
      }
    }

    selectedCols.push(bestCol);
    usedChars.add(bestCol.slots[bestCol.slots.length - 1].animCfg.charKey);
  }

  // Non-linear trigger order (center -> left -> right) so spotlight feels organic rather than mechanical
  const triggerOrder =
    selectedCols.length === 3 ? [1, 0, 2] : selectedCols.map((_, idx) => idx);
  const usedActions = new Set();
  const slotSpan = 1 / selectedCols.length;

  triggerOrder.forEach((colPosition, orderIdx) => {
    const col = selectedCols[colPosition];
    const topSlot = col.slots[col.slots.length - 1];
    const cfg = topSlot.animCfg;
    const action = pickTopAction(cfg.charKey, col.colIdx, col.slots.length, usedActions);
    usedActions.add(action);

    cfg.topAction = action;
    cfg.topActionDur = TOP_ACTION_DURATIONS[action] || 0.27;
    cfg.topActionStart = (orderIdx * slotSpan + 0.03) % 1;
  });
}

function buildSlotAnimConfig(charKey, colIdx, slotIdx, stackH, royalTier) {
  const isTop = slotIdx === stackH - 1;
  const rAction = hash01(colIdx, slotIdx, 11);
  let actionType = 'groove';
  if (charKey === 'neru') {
    actionType = rAction < 0.72 ? 'phoneCheck' : 'peek';
  } else if (charKey === 'luka') {
    actionType = rAction < 0.48 ? 'gracefulWave' : 'peek';
  } else if (rAction < 0.28) {
    actionType = 'waveR';
  } else if (rAction < 0.52) {
    actionType = 'waveL';
  } else if (rAction < 0.72) {
    actionType = 'cheer';
  } else if (rAction < 0.88) {
    actionType = 'peek';
  } else {
    actionType = 'groove';
  }

  const canAction = hash01(colIdx, slotIdx, 15) < (isTop ? 0.45 : 0.62);
  const canBlink = hash01(colIdx, slotIdx, 12) < 0.28;
  const blinkCenter = 0.07 + hash01(colIdx, slotIdx, 2) * 0.86;
  const doubleBlink = canBlink && hash01(colIdx, slotIdx, 3) < 0.14;
  const actionStart = hash01(colIdx, slotIdx, 4);
  const peekDir = hash01(colIdx, slotIdx, 5) < 0.5 ? -1 : 1;
  const phaseOffset =
    colIdx * 0.44 + slotIdx * 0.62 + hash01(colIdx, slotIdx, 6) * 1.4;
  const bounceHarmonic =
    charKey === 'luka' || charKey === 'neru'
      ? 1
      : hash01(colIdx, slotIdx, 7) < 0.35
        ? 2
        : 1;

  const hopHeight = royalTier !== 'none' ? 0.09 : 0.135;

  return {
    charKey,
    isTop,
    royalTier,
    profile: CHAR_MOTION_PROFILES[charKey] || CHAR_MOTION_PROFILES.miku,
    canAction,
    actionType,
    actionStart,
    peekDir,
    canBlink,
    blinkCenter,
    doubleBlink,
    phaseOffset,
    bounceHarmonic,
    topAction: null,
    topActionStart: 0,
    topActionDur: 0,
    hopHeight
  };
}

/**
 * Builds the Close-Up Character Showcase scene: Neru, Rin, Len, Teto, Luka, Miku + a 4-high stack!
 */
function buildTrioShowcaseScene() {
  const root = new THREE.Group();

  // Sleek dark display pedestal wide enough for all 6 heroes + stacked tower
  const pedestal = new THREE.Mesh(
    new RoundedBoxGeometry(11.8, 0.38, 3.0, 5, 0.12),
    new THREE.MeshStandardMaterial({
      color: '#101524',
      roughness: 0.48,
      metalness: 0.22,
      envMapIntensity: 0.28
    })
  );
  pedestal.position.set(0.45, -0.19, 0);
  pedestal.receiveShadow = true;
  root.add(pedestal);

  // Subtle glowing accent sockets under each character
  const socketColors = [
    { x: -4.25, color: '#f5c531' }, // Neru
    { x: -2.75, color: '#ffd438' }, // Rin
    { x: -1.25, color: '#38bdf8' }, // Len
    { x: 0.25, color: '#dc3558' },  // Teto
    { x: 1.75, color: '#f472b6' },  // Luka
    { x: 3.25, color: '#25d4cc' },  // Miku
    { x: 4.88, color: '#818cf8' }   // Stack
  ];
  const animatedDiscs = [];
  for (let idx = 0; idx < socketColors.length; idx++) {
    const s = socketColors[idx];
    const discMat = new THREE.MeshStandardMaterial({
      color: '#1f2840',
      emissive: s.color,
      emissiveIntensity: 0.35,
      roughness: 0.4
    });
    const disc = new THREE.Mesh(
      new THREE.CylinderGeometry(0.56, 0.60, 0.04, 32),
      discMat
    );
    disc.position.set(s.x, 0.01, 0);
    disc.receiveShadow = true;
    root.add(disc);
    animatedDiscs.push({ material: discMat, baseEmissive: 0.35, colIdx: idx });
  }

  // Individual hero characters front & center
  const heroLineup = [
    { key: 'neru', x: -4.25, rotY: 0.26 },
    { key: 'rin', x: -2.75, rotY: 0.16 },
    { key: 'len', x: -1.25, rotY: 0.08 },
    { key: 'teto', x: 0.25, rotY: -0.02 },
    { key: 'luka', x: 1.75, rotY: -0.10 },
    { key: 'miku', x: 3.25, rotY: -0.20 }
  ];
  const heroEntries = [];
  heroLineup.forEach((h, idx) => {
    const ch = templates[h.key].clone();
    ch.rotation.order = 'ZYX';
    ch.position.set(h.x, 0.03, 0.15);
    ch.rotation.set(0, h.rotY, 0, 'ZYX');
    root.add(ch);
    heroEntries.push({ mesh: ch, baseX: h.x, baseRotY: h.rotY, colIdx: idx });
  });

  // Mini 4-high stacked tower on the right showcasing Rin, Len, Luka, and Miku stacked together
  const stackStep = 1.22;
  const stackOrder = ['rin', 'len', 'luka', 'miku'];
  const stackEntries = [];
  stackOrder.forEach((key, idx) => {
    const ch = templates[key].clone();
    ch.rotation.order = 'ZYX';
    const baseRotY = -0.24 + (idx - 1.5) * 0.10;
    ch.position.set(4.88, 0.03 + idx * stackStep, -0.1);
    ch.rotation.set(0, baseRotY, 0, 'ZYX');
    root.add(ch);
    stackEntries.push({ mesh: ch, slotIdx: idx, baseRotY });
  });

  const animator = {
    reset() {
      resetRimLights();
      for (const d of animatedDiscs) {
        d.material.emissiveIntensity = d.baseEmissive;
      }
      for (const h of heroEntries) {
        h.mesh.position.set(h.baseX, 0.03, 0.15);
        h.mesh.rotation.set(0, h.baseRotY, 0, 'ZYX');
        h.mesh.scale.set(1, 1, 1);
      }
      for (const s of stackEntries) {
        s.mesh.position.set(4.88, 0.03 + s.slotIdx * stackStep, -0.1);
        s.mesh.rotation.set(0, s.baseRotY, 0, 'ZYX');
        s.mesh.scale.set(1, 1, 1);
      }
    },
    update(progress) {
      const omega = progress * Math.PI * 2;
      if (rimRightLight) rimRightLight.intensity = 1.25 * (1 + 0.07 * Math.sin(omega));
      if (rimLeftLight) rimLeftLight.intensity = 0.72 * (1 - 0.07 * Math.sin(omega));

      for (const d of animatedDiscs) {
        const wave = 0.5 + 0.5 * Math.sin(2 * omega - d.colIdx * 0.55);
        d.material.emissiveIntensity = d.baseEmissive * (0.82 + 0.34 * wave);
      }

      for (const h of heroEntries) {
        const phase = omega - h.colIdx * 0.55;
        const bounce = Math.cos(2 * phase);
        const sway = Math.sin(phase);
        const sy = 1 + bounce * 0.009;
        const sxz = 1 / Math.sqrt(sy);
        h.mesh.position.set(h.baseX, 0.03, 0.15);
        h.mesh.rotation.set(
          bounce * 0.006,
          h.baseRotY + Math.sin(phase + 0.35) * 0.024,
          -sway * 0.006,
          'ZYX'
        );
        h.mesh.scale.set(sxz, sy, sxz);
      }

      let curX = 4.88;
      let curY = 0.03;
      const colPhase = heroEntries.length * 0.55;
      for (const s of stackEntries) {
        const phase = omega - colPhase - s.slotIdx * 0.22;
        const bounce = Math.cos(2 * phase);
        const sway = Math.sin(phase);
        const sy = 1 + bounce * 0.009;
        const sxz = 1 / Math.sqrt(sy);
        const swayZ = -sway * (0.0045 + s.slotIdx * 0.0007);
        s.mesh.position.set(curX, curY, -0.1);
        s.mesh.rotation.set(
          bounce * 0.006,
          s.baseRotY + Math.sin(phase + 0.35) * 0.024,
          swayZ,
          'ZYX'
        );
        s.mesh.scale.set(sxz, sy, sxz);
        const stepH = stackStep * sy;
        curX += -Math.sin(swayZ) * stepH;
        curY += Math.cos(swayZ) * stepH;
      }
    }
  };

  // Frame camera cleanly across all 6 heroes + 4-high stack
  graphFrameState = null;
  activeCamera = perspectiveCamera;
  controls.object = activeCamera;
  perspectiveCamera.fov = 27;
  perspectiveCamera.aspect = window.innerWidth / window.innerHeight;
  perspectiveCamera.updateProjectionMatrix();
  perspectiveCamera.position.set(0.42, 3.35, 15.6);
  controls.target.set(0.42, 2.02, 0);
  controls.update();

  return { root, animator };
}

/**
 * Builds a crisp high-DPI obsidian nameplate placed directly beneath the pedestal showing
 * each column's day number on row 1 and grouped month span labels on row 2.
 * High-contrast dark pill backing guarantees legibility on both GitHub Light and Dark themes.
 */
function buildDateMonthPlate({
  recentDays,
  plateWidth,
  offsetX,
  slotSpacing,
  frontDir
}) {
  const canvasW = 2048;
  const canvasH = 148;
  const plateHeight = plateWidth * (canvasH / canvasW);

  const canvas = document.createElement('canvas');
  canvas.width = canvasW;
  canvas.height = canvasH;
  const ctx = canvas.getContext('2d');

  // Helper for rounded rectangle path
  const roundRect = (x, y, w, h, r) => {
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.lineTo(x + w - r, y);
    ctx.quadraticCurveTo(x + w, y, x + w, y + r);
    ctx.lineTo(x + w, y + h - r);
    ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
    ctx.lineTo(x + r, y + h);
    ctx.quadraticCurveTo(x, y + h, x, y + h - r);
    ctx.lineTo(x, y + r);
    ctx.quadraticCurveTo(x, y, x + r, y);
    ctx.closePath();
  };

  // Sleek obsidian pill surface matching pedestal aesthetic
  const pad = 4;
  const grad = ctx.createLinearGradient(0, pad, 0, canvasH - pad);
  grad.addColorStop(0, '#141c2e');
  grad.addColorStop(1, '#0c111d');
  roundRect(pad, pad, canvasW - pad * 2, canvasH - pad * 2, 22);
  ctx.fillStyle = grad;
  ctx.fill();
  ctx.lineWidth = 2.5;
  ctx.strokeStyle = 'rgba(148, 163, 184, 0.24)';
  ctx.stroke();

  // Subtle horizontal divider separating Date row (top) and Month row (bottom)
  const dividerY = 78;
  ctx.beginPath();
  ctx.moveTo(28, dividerY);
  ctx.lineTo(canvasW - 28, dividerY);
  ctx.lineWidth = 1.8;
  ctx.strokeStyle = 'rgba(148, 163, 184, 0.16)';
  ctx.stroke();

  const worldXToPx = (wx) => ((wx + plateWidth * 0.5) / plateWidth) * canvasW;
  const cellPx = (slotSpacing / plateWidth) * canvasW;

  // Row 1: Date numbers centered precisely under each chibi column
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = '700 40px ui-sans-serif, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif';

  for (let i = 0; i < recentDays.length; i++) {
    const dayEntry = recentDays[i];
    const parsed = parseISODate(dayEntry?.displayDate || dayEntry?.date);
    if (!parsed) continue;

    const px = worldXToPx(offsetX + i * slotSpacing);
    const royalTier = getRoyalTier(dayEntry?.count);

    if (royalTier === 'king') {
      ctx.fillStyle = '#fda4af';
    } else if (royalTier === 'crown') {
      ctx.fillStyle = '#fde047';
    } else if ((dayEntry?.count || 0) > 0) {
      ctx.fillStyle = '#f1f5f9';
    } else {
      ctx.fillStyle = '#64748b';
    }

    ctx.fillText(String(parsed.day), px, 42);
  }

  // Row 2: Grouped month labels + clean span accent lines beneath the dates
  const monthSpans = getMonthSpans(recentDays);
  const monthRowY = 113;
  ctx.font = '700 31px ui-sans-serif, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif';

  for (let sIdx = 0; sIdx < monthSpans.length; sIdx++) {
    const span = monthSpans[sIdx];
    const startPx = worldXToPx(offsetX + span.startIdx * slotSpacing);
    const endPx = worldXToPx(offsetX + span.endIdx * slotSpacing);
    const midPx = (startPx + endPx) * 0.5;
    const spanLeft = startPx - cellPx * 0.42;
    const spanRight = endPx + cellPx * 0.42;

    const labelText = span.label.toUpperCase();
    const textW = ctx.measureText(labelText).width;
    const lineGap = 18;

    // Flanking accent lines when the month span is wide enough
    if (midPx - textW * 0.5 - lineGap > spanLeft + 14) {
      ctx.beginPath();
      ctx.moveTo(spanLeft, monthRowY);
      ctx.lineTo(midPx - textW * 0.5 - lineGap, monthRowY);
      ctx.moveTo(midPx + textW * 0.5 + lineGap, monthRowY);
      ctx.lineTo(spanRight, monthRowY);
      ctx.lineWidth = 2.6;
      ctx.lineCap = 'round';
      ctx.strokeStyle = 'rgba(56, 189, 248, 0.42)';
      ctx.stroke();
    }

    // Subtle vertical tick marking the boundary between consecutive months
    if (sIdx > 0) {
      const boundaryPx = startPx - cellPx * 0.5;
      ctx.beginPath();
      ctx.moveTo(boundaryPx, dividerY + 12);
      ctx.lineTo(boundaryPx, canvasH - 16);
      ctx.lineWidth = 2;
      ctx.strokeStyle = 'rgba(148, 163, 184, 0.26)';
      ctx.stroke();
    }

    ctx.fillStyle = '#7dd3fc';
    ctx.fillText(labelText, midPx, monthRowY + 1);
  }

  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = renderer.capabilities.getMaxAnisotropy();
  texture.needsUpdate = true;

  const mesh = new THREE.Mesh(
    new THREE.PlaneGeometry(plateWidth, plateHeight),
    new THREE.MeshBasicMaterial({
      map: texture,
      transparent: true,
      toneMapped: false
    })
  );

  // Tilt perpendicular to frontDir so typography has zero perspective/projection foreshortening
  mesh.rotation.x = -Math.atan2(frontDir.y, frontDir.z);

  return { mesh, plateHeight };
}

/**
 * Builds the 2D-layout, 3D-diorama Contribution Shelf for the most recent N days (default 14 days / 2 weeks).
 * Uses the Trio Showcase front-facing pedestal aesthetic with a straight OrthographicCamera so every
 * stacked chibi (up to STACK_ROSTER.length high, extensible as more characters are added) is crystal clear.
 */
function buildContributionGraphScene(weeks) {
  const root = new THREE.Group();
  const maxStack = STACK_ROSTER.length;
  const recentDays = getRecentDays(weeks, recentDaysCount).map((d) => ({ ...d }));
  if (demoRoyal && recentDays.length >= 10) {
    // Optional visual showcase of 50+ (Royal Crown) and 100+ (Royal Crown + King's Cape)
    recentDays[6] = { ...recentDays[6], count: 58 };
    recentDays[9] = { ...recentDays[9], count: 112 };
  }
  const numCols = recentDays.length;

  const slotSpacing = 1.48;
  const stackStepY = 1.22;
  const totalSpan = (numCols - 1) * slotSpacing;
  const offsetX = -totalSpan / 2;

  // Sleek dark obsidian display pedestal matching the Trio Showcase aesthetic
  const pedestalWidth = totalSpan + 2.3;
  const pedestalDepth = 2.75;
  const pedestalHeight = 0.42;
  const pedestal = new THREE.Mesh(
    new RoundedBoxGeometry(pedestalWidth, pedestalHeight, pedestalDepth, 5, 0.13),
    new THREE.MeshStandardMaterial({
      color: '#101524',
      roughness: 0.48,
      metalness: 0.22,
      envMapIntensity: 0.28
    })
  );
  pedestal.position.set(0, -pedestalHeight / 2, 0);
  pedestal.receiveShadow = true;
  root.add(pedestal);

  const socketAccentMap = {
    neru: '#f5c531',
    rin: '#ffd438',
    len: '#38bdf8',
    teto: '#dc3558',
    luka: '#f472b6',
    miku: '#25d4cc'
  };

  const discGeo = new THREE.CylinderGeometry(0.55, 0.59, 0.04, 32);

  const batches = {};
  for (const key of Object.keys(templates)) {
    batches[key] = [];
  }
  const animatedColumns = [];
  const animatedDiscs = [];

  for (let i = 0; i < numCols; i++) {
    const dayEntry = recentDays[i];
    const x = offsetX + i * slotSpacing;
    const stackH = dayToStackHeight(dayEntry, maxStack);
    const dayRoster = getShuffledRosterForDay(dayEntry, i);
    const royalTier = getRoyalTier(dayEntry?.count);

    const topChar = stackH > 0 ? pickCharacterForSlot(stackH - 1, stackH, currentPattern, dayRoster) : null;
    let accentColor = topChar ? socketAccentMap[topChar] || '#818cf8' : '#0f172a';
    let emissiveIntensity = stackH > 0 ? 0.36 : 0.08;
    if (royalTier === 'crown') {
      accentColor = '#f8c63d';
      emissiveIntensity = 0.50;
    } else if (royalTier === 'king') {
      accentColor = '#ff335c';
      emissiveIntensity = 0.58;
    }

    const discMat = new THREE.MeshStandardMaterial({
      color: stackH > 0 ? '#1f2840' : '#161d2f',
      emissive: accentColor,
      emissiveIntensity,
      roughness: 0.42
    });
    const disc = new THREE.Mesh(discGeo, discMat);
    disc.position.set(x, 0.01, 0);
    disc.receiveShadow = true;
    root.add(disc);
    animatedDiscs.push({
      material: discMat,
      baseEmissive: emissiveIntensity,
      colIdx: i,
      active: stackH > 0,
      royalTier
    });

    const columnSlots = [];

    for (let s = 0; s < stackH; s++) {
      const charKey = pickCharacterForSlot(s, stackH, currentPattern, dayRoster);
      const jitter = cellJitter(0, i, s);
      const posY = 0.03 + s * stackStepY;
      const rotY = jitter * 0.11;
      const rotZ = jitter * 0.008;

      const transform = {
        position: new THREE.Vector3(x, posY, 0.04),
        // Gentle natural head turn toward viewer while keeping towers strictly vertical & grounded
        rotationX: 0,
        rotationY: rotY,
        rotationZ: rotZ,
        scaleX: 1.0,
        scaleY: 1.0,
        scaleZ: 1.0,
        scale: 1.0,
        parts: createEmptyAnimParts()
      };

      if (batches[charKey]) {
        batches[charKey].push(transform);
      }

      let royalAnchor = null;
      let royalCape = null;
      const royalMaterials = [];

      // Attach Royal Crown (50+) and King's Cape (100+) onto the top chibi of milestone days
      if (s === stackH - 1 && royalTier !== 'none') {
        royalAnchor = new THREE.Group();
        royalAnchor.rotation.order = 'ZYX';
        royalAnchor.position.set(x, posY, 0.04);
        royalAnchor.rotation.set(0, rotY, rotZ, 'ZYX');

        const crown = royalCrownTemplate.clone();
        // Clone emissive materials per crown instance so each milestone gleams at its own wave phase
        const clonedMatMap = new Map();
        crown.traverse((obj) => {
          if (obj.isMesh && obj.material && obj.material.emissiveIntensity > 0) {
            let cloned = clonedMatMap.get(obj.material);
            if (!cloned) {
              cloned = obj.material.clone();
              clonedMatMap.set(obj.material, cloned);
              royalMaterials.push({
                material: cloned,
                baseEmissive: cloned.emissiveIntensity
              });
            }
            obj.material = cloned;
          }
        });
        const crownOff = getCrownOffsetForCharacter(charKey);
        crown.position.set(0, crownOff.y, crownOff.z);
        crown.rotation.x = crownOff.rotX;
        royalAnchor.add(crown);

        if (royalTier === 'king') {
          royalCape = royalCapeTemplate.clone();
          royalAnchor.add(royalCape);
        }

        root.add(royalAnchor);
      }

      const animCfg = buildSlotAnimConfig(charKey, i, s, stackH, royalTier);

      columnSlots.push({
        slotIdx: s,
        basePosY: posY,
        baseRotY: rotY,
        baseRotZ: rotZ,
        animCfg,
        transform,
        royalAnchor,
        royalCape,
        royalMaterials
      });
    }

    if (columnSlots.length > 0) {
      animatedColumns.push({
        colIdx: i,
        baseX: x,
        slots: columnSlots
      });
    }
  }

  assignSpotlightTopSchedule(animatedColumns);

  // Add instanced character batches and retain handles for per-frame matrix updates
  const batchGroups = {};
  for (const key of Object.keys(batches)) {
    const group = createInstancedCharacterBatch(templates[key], batches[key]);
    batchGroups[key] = group;
    root.add(group);
  }

  const animator = {
    reset() {
      resetRimLights();
      for (const d of animatedDiscs) {
        d.material.emissiveIntensity = d.baseEmissive;
      }
      for (const col of animatedColumns) {
        for (const slot of col.slots) {
          const t = slot.transform;
          t.position.set(col.baseX, slot.basePosY, 0.04);
          t.rotationX = 0;
          t.rotationY = slot.baseRotY;
          t.rotationZ = slot.baseRotZ;
          t.scaleX = 1;
          t.scaleY = 1;
          t.scaleZ = 1;
          resetAnimParts(t.parts);
          if (slot.royalAnchor) {
            slot.royalAnchor.position.set(col.baseX, slot.basePosY, 0.04);
            slot.royalAnchor.rotation.set(0, slot.baseRotY, slot.baseRotZ, 'ZYX');
            slot.royalAnchor.scale.set(1, 1, 1);
            for (const m of slot.royalMaterials) {
              m.material.emissiveIntensity = m.baseEmissive;
            }
            if (slot.royalCape) {
              slot.royalCape.rotation.set(0, 0, 0);
            }
          }
        }
      }
      for (const key of Object.keys(batchGroups)) {
        batchGroups[key].userData.updateTransforms?.(batches[key]);
      }
    },
    update(progress) {
      const omega = progress * Math.PI * 2;

      // Keep studio rim lights steady in graph mode so static pedestal/nameplate pixels compress cleanly
      resetRimLights();

      // Subtle LED socket pulse on active columns only (inactive sockets stay static for WebP compression)
      for (const d of animatedDiscs) {
        if (d.active) {
          const colPhase = d.colIdx * 0.42;
          const wave = 0.5 + 0.5 * Math.sin(2 * omega - colPhase);
          const boost = d.royalTier !== 'none' ? 0.36 : 0.24;
          d.material.emissiveIntensity = d.baseEmissive * (0.86 + boost * wave);
        } else {
          d.material.emissiveIntensity = d.baseEmissive;
        }
      }

      // Per-chibi staggered micro-motions: blinking, arm waves, signature hair/prop motion & top mini-hops
      for (const col of animatedColumns) {
        let curX = col.baseX;
        let curY = 0.03;

        for (const slot of col.slots) {
          const cfg = slot.animCfg;
          const prof = cfg.profile;
          const phase = omega - cfg.phaseOffset;
          const bouncePhase = cfg.bounceHarmonic * omega - cfg.phaseOffset;
          const bounce = Math.cos(bouncePhase);
          const sway = Math.sin(phase);

          // 1. Base squash-and-stretch & tower-safe sway
          let sy = 1 + bounce * prof.bounceAmp;
          const towerTiltScale = cfg.isTop ? 1.35 : 0.72;
          let swayZ = -sway * prof.swayAmp * towerTiltScale;
          let rotY = slot.baseRotY + Math.sin(phase + 0.45) * prof.turnAmp;
          let rotX = bounce * (prof.bounceAmp * 0.65);
          let hopY = 0;

          // 2. Sparse asynchronous eye blink (~28% of chibis per loop so it stays subtle & natural)
          let blinkAmt = 0;
          if (cfg.canBlink) {
            blinkAmt = periodicPulse(progress, cfg.blinkCenter, 0.030);
            if (cfg.doubleBlink) {
              const secondCenter = (cfg.blinkCenter + 0.095) % 1;
              blinkAmt = Math.max(blinkAmt, periodicPulse(progress, secondCenter, 0.026));
            }
          }
          let eyeScaleY = 1 - 0.90 * blinkAmt;

          // 3. Base idle arm motion (subtle gentle swing)
          let armLRz = -Math.sin(phase) * prof.armIdleAmp;
          let armRRz = Math.sin(phase + 0.6) * prof.armIdleAmp;
          let armLRx = Math.cos(phase) * 0.06;
          let armRRx = -Math.cos(phase + 0.6) * 0.06;
          let legLRx = 0;
          let legRRx = 0;
          let legLRz = 0;
          let legRRz = 0;

          // Pre-check spotlight top-action window so generic burst yields smoothly during top showcase
          const topU = cfg.topAction
            ? periodicWindowPhase(progress, cfg.topActionStart, cfg.topActionDur)
            : -1;
          const topYield = topU >= 0 ? 1 - Math.sin(topU * Math.PI) : 1;

          // 4. Staggered per-chibi micro-action burst
          const actionDur = cfg.actionType === 'phoneCheck' ? 0.34 : 0.30;
          const actU = cfg.canAction
            ? periodicWindowPhase(progress, cfg.actionStart, actionDur)
            : -1;
          if (actU >= 0 && topYield > 0.01) {
            const env = Math.sin(actU * Math.PI) * topYield; // 0 -> 1 -> 0 smooth envelope
            const envSmooth = env * env * (3 - 2 * env);

            if (cfg.actionType === 'waveR') {
              // Viewer-right arm lifts up (+rz) and gives a gentle wave
              const waveOsc = Math.sin(actU * Math.PI * 2);
              armRRz += envSmooth * 0.58 + env * waveOsc * 0.22;
              armRRx += envSmooth * 0.20;
              swayZ += envSmooth * 0.026 * (cfg.isTop ? 1.15 : 0.65);
              rotY += envSmooth * -0.075;
            } else if (cfg.actionType === 'waveL') {
              // Viewer-left arm lifts up (-rz) and gives a gentle wave
              const waveOsc = Math.sin(actU * Math.PI * 2);
              armLRz -= envSmooth * 0.58 + env * waveOsc * 0.22;
              armLRx += envSmooth * 0.20;
              swayZ -= envSmooth * 0.026 * (cfg.isTop ? 1.15 : 0.65);
              rotY += envSmooth * 0.075;
            } else if (cfg.actionType === 'cheer') {
              // Both stubby arms lift & sway gently together
              const wiggle = Math.sin(actU * Math.PI * 2) * 0.14;
              armLRz -= envSmooth * 0.42 + env * wiggle;
              armRRz += envSmooth * 0.42 - env * wiggle;
              armLRx += envSmooth * 0.14;
              armRRx += envSmooth * 0.14;
              sy += env * Math.sin(actU * Math.PI * 2) * 0.012;
            } else if (cfg.actionType === 'peek') {
              // Curious head turn & subtle tilt
              rotY += envSmooth * cfg.peekDir * 0.18;
              swayZ += envSmooth * cfg.peekDir * 0.030 * (cfg.isTop ? 1.2 : 0.65);
              rotX -= envSmooth * 0.026;
            } else if (cfg.actionType === 'phoneCheck') {
              // Neru raises her right arm (viewer-left, holding phone) & glances toward it
              const tap = Math.sin(actU * Math.PI * 3) * 0.05;
              armLRz -= envSmooth * 0.42 + env * tap;
              armLRx += envSmooth * 0.34;
              rotY -= envSmooth * 0.13;
              rotX += envSmooth * 0.045;
              swayZ += envSmooth * 0.022 * (cfg.isTop ? 1.15 : 0.65);
            } else if (cfg.actionType === 'gracefulWave') {
              // Luka's calm, serene soft wave
              const slowWave = Math.sin(actU * Math.PI * 2);
              armRRz += envSmooth * 0.40 + env * slowWave * 0.12;
              armRRx += envSmooth * 0.16;
              rotY += envSmooth * -0.07;
              swayZ += envSmooth * 0.018 * (cfg.isTop ? 1.1 : 0.65);
            } else {
              // Groove: relaxed alternating arm swing
              const grooveOsc = Math.sin(actU * Math.PI * 2);
              armLRz -= env * grooveOsc * 0.22;
              armRRz -= env * grooveOsc * 0.22;
              swayZ += env * grooveOsc * 0.018 * (cfg.isTop ? 1.15 : 0.6);
            }
          }

          // 5. Varied spotlight showcase animations exclusively for top-of-stack chibis
          let extraHairFlare = 0;
          let extraHairSway = 0;
          let extraHairX = 0;
          let extraCapeFlutter = 0;

          if (topU >= 0) {
            const env = Math.sin(topU * Math.PI);
            const envS = env * env * (3 - 2 * env);

            if (cfg.topAction === 'hop') {
              if (topU < 0.18) {
                const q = Math.sin((topU / 0.18) * Math.PI);
                sy -= q * 0.046;
                rotX += q * 0.042;
              } else if (topU < 0.80) {
                const airU = (topU - 0.18) / 0.62;
                const air = Math.sin(airU * Math.PI);
                hopY = air * cfg.hopHeight;
                sy += Math.sin(airU * Math.PI * 2) * 0.024;
                armLRz -= air * 0.48;
                armRRz += air * 0.48;
                legLRx += air * 0.28;
                legRRx += air * 0.28;
                legLRz -= air * 0.14;
                legRRz += air * 0.14;
                extraHairFlare += air * 0.18;
                extraCapeFlutter += air * 0.07;
              } else {
                const landU = (topU - 0.80) / 0.20;
                const q = Math.sin(landU * Math.PI);
                sy -= q * 0.048;
                rotX += q * 0.036;
              }
            } else if (cfg.topAction === 'balance') {
              // Calm playful tightrope wobble on top of tall stacks
              const wobble = Math.sin(topU * Math.PI * 2) * envS;
              const flail = Math.sin(topU * Math.PI * 3) * env;
              swayZ += wobble * 0.13;
              rotY += wobble * 0.13;
              armLRz -= envS * 0.46 + flail * 0.20;
              armRRz += envS * 0.46 - flail * 0.20;
              legLRx += Math.max(0, -wobble) * 0.24;
              legRRx += Math.max(0, wobble) * 0.24;
              extraHairSway += wobble * 0.16;
              extraCapeFlutter += Math.abs(wobble) * 0.045;
            } else if (cfg.topAction === 'banzai') {
              // Unhurried joyful overhead double-arm cheer
              const pump = Math.sin(topU * Math.PI);
              armLRz -= envS * 0.86;
              armRRz += envS * 0.86;
              armLRx += envS * 0.22;
              armRRx += envS * 0.22;
              sy += env * Math.sin(topU * Math.PI * 2) * 0.026;
              hopY = envS * 0.032;
              swayZ += Math.sin(topU * Math.PI * 2) * env * 0.04;
              extraHairFlare += pump * 0.15;
              extraCapeFlutter += pump * 0.035;
            } else if (cfg.topAction === 'march') {
              // Relaxed alternating left-right foot tap perched on top
              const step = Math.sin(topU * Math.PI * 2);
              legLRx += envS * Math.max(0, step) * 0.40;
              legRRx += envS * Math.max(0, -step) * 0.40;
              armLRx -= envS * step * 0.34;
              armRRx += envS * step * 0.34;
              armLRz -= envS * 0.22;
              armRRz += envS * 0.22;
              swayZ += envS * step * 0.048;
              rotY += envS * step * 0.085;
              sy += envS * Math.abs(step) * 0.018;
              extraHairSway += envS * step * 0.09;
            } else if (cfg.topAction === 'elegantBow') {
              // Luka's serene, regal forward bow with softly closing eyes
              rotX += envS * 0.22;
              sy -= envS * 0.024;
              rotY += Math.sin(topU * Math.PI * 2) * env * 0.06;
              armLRz -= envS * 0.30;
              armRRz += envS * 0.30;
              armLRx += envS * 0.16;
              armRRx += envS * 0.16;
              extraHairX += envS * 0.06;
              eyeScaleY = Math.min(eyeScaleY, 1 - 0.86 * envS * envS);
            } else if (cfg.topAction === 'tsunPhone') {
              // Neru's tsundere turn away while raising & checking her phone
              const tap = Math.sin(topU * Math.PI * 3) * 0.06;
              rotY += envS * 0.34;
              rotX -= envS * 0.045;
              swayZ -= envS * 0.055;
              armLRz -= envS * 0.66 + env * tap;
              armLRx += envS * 0.46;
              armRRz -= envS * 0.12;
              extraHairSway += envS * 0.15;
            }
          }

          // 6. Secondary motion for character-specific hair, drills, bow loops, ponytail & ahoge
          const hairLag = Math.sin(bouncePhase - 0.55);
          const swayLag = Math.sin(phase - 0.45);
          let hairLRz = 0;
          let hairRRz = 0;
          let hairLRx = 0;
          let hairRRx = 0;
          let accentRz = 0;
          let accentRx = 0;

          if (cfg.charKey === 'rin') {
            // Rin's oversized white ribbon bow loops perk up/down with her energetic bounce!
            const perk = (hairLag * 0.5 + 0.5) * prof.hairAmp + extraHairFlare * 0.72;
            hairLRz = -perk - extraHairSway * 0.45;
            hairRRz = perk - extraHairSway * 0.45;
            hairLRx = -swayLag * 0.05 + extraHairX;
            hairRRx = swayLag * 0.05 + extraHairX;
          } else if (cfg.charKey === 'luka') {
            // Luka's flowing sakura hair sways softly & gracefully
            const billow = hairLag * prof.hairAmp + extraHairFlare * 0.25;
            hairLRz = -Math.max(-0.02, billow) - swayLag * 0.028 - extraHairSway * 0.25;
            hairRRz = Math.max(-0.02, billow) - swayLag * 0.028 - extraHairSway * 0.25;
            hairLRx = Math.sin(phase - 0.6) * 0.022 + extraHairX;
            hairRRx = Math.sin(phase - 0.6) * 0.022 + extraHairX;
          } else if (cfg.charKey === 'len') {
            // Len's spiky back ponytail wags playfully & crown spikes bounce
            hairRRz = hairLag * prof.hairAmp + extraHairFlare * 0.75 + extraHairSway * 0.65;
            hairRRx = swayLag * 0.10 + extraHairX;
            const topScale = cfg.isTop ? 1.0 : 0.45;
            accentRz = (swayLag * prof.accentAmp + extraHairSway * 0.55) * topScale;
            accentRx = (-hairLag * (prof.accentAmp * 0.7) + extraHairX) * topScale;
          } else {
            // Miku twintails, Teto twin drills, Neru side ponytail (hairR)
            const flare = hairLag * prof.hairAmp + extraHairFlare;
            hairLRz = -flare - swayLag * 0.055 - extraHairSway;
            hairRRz = flare - swayLag * 0.055 - extraHairSway;
            hairLRx = Math.cos(phase - 0.5) * 0.06 + extraHairX;
            hairRRx = -Math.cos(phase - 0.5) * 0.06 + extraHairX;

            if (prof.accentAmp > 0) {
              // Teto's bouncy signature ahoge!
              const topScale = cfg.isTop ? 1.0 : 0.42;
              accentRz =
                (Math.sin(2 * omega - cfg.phaseOffset - 0.4) * prof.accentAmp +
                  extraHairFlare * 0.8 +
                  extraHairSway * 0.7) *
                topScale;
              accentRx =
                (Math.cos(2 * omega - cfg.phaseOffset - 0.4) * (prof.accentAmp * 0.55) +
                  extraHairX) *
                topScale;
            }
          }

          const sxz = 1 / Math.sqrt(sy);
          const rotZ = slot.baseRotZ + swayZ;

          const t = slot.transform;
          t.position.set(curX, curY + hopY, 0.04);
          t.rotationX = rotX;
          t.rotationY = rotY;
          t.rotationZ = rotZ;
          t.scaleX = sxz;
          t.scaleY = sy;
          t.scaleZ = sxz;

          const p = t.parts;
          p.eyeL.sy = eyeScaleY;
          p.eyeR.sy = eyeScaleY;
          p.armL.rx = armLRx; p.armL.ry = 0; p.armL.rz = armLRz;
          p.armR.rx = armRRx; p.armR.ry = 0; p.armR.rz = armRRz;
          p.legL.rx = legLRx; p.legL.ry = 0; p.legL.rz = legLRz;
          p.legR.rx = legRRx; p.legR.ry = 0; p.legR.rz = legRRz;
          p.hairL.rx = hairLRx; p.hairL.ry = 0; p.hairL.rz = hairLRz;
          p.hairR.rx = hairRRx; p.hairR.ry = 0; p.hairR.rz = hairRRz;
          p.accentTop.rx = accentRx; p.accentTop.ry = 0; p.accentTop.rz = accentRz;

          if (slot.royalAnchor) {
            slot.royalAnchor.position.set(curX, curY + hopY, 0.04);
            slot.royalAnchor.rotation.set(rotX, rotY, rotZ, 'ZYX');
            slot.royalAnchor.scale.set(sxz, sy, sxz);

            const gleam = 0.5 + 0.5 * Math.sin(2 * phase + 0.4);
            for (const m of slot.royalMaterials) {
              m.material.emissiveIntensity = m.baseEmissive * (0.88 + 0.42 * gleam);
            }
            if (slot.royalCape) {
              slot.royalCape.rotation.x = Math.sin(2 * phase) * 0.018 + extraCapeFlutter;
              slot.royalCape.rotation.z = Math.cos(phase) * 0.012;
            }
          }

          const stepH = stackStepY * sy;
          curX += -Math.sin(swayZ) * stepH;
          curY += Math.cos(swayZ) * stepH;
        }
      }

      for (const key of Object.keys(batchGroups)) {
        batchGroups[key].userData.updateTransforms?.(batches[key]);
      }
    }
  };

  const frontDir = new THREE.Vector3(0, 0.132, 1.0).normalize();

  // Crisp date & month nameplate aligned directly beneath the pedestal front edge
  const { mesh: labelPlate, plateHeight } = buildDateMonthPlate({
    recentDays,
    plateWidth: pedestalWidth,
    offsetX,
    slotSpacing,
    frontDir
  });
  const labelPlateZ = pedestalDepth / 2;
  const labelPlateY = -pedestalHeight - 0.18 - plateHeight * 0.5;
  labelPlate.position.set(0, labelPlateY, labelPlateZ);
  root.add(labelPlate);

  // Fixed reference 3D bounds for numCols x maxStack (including headroom for animated bounce, Royal Crown & bottom nameplate)
  const halfW = pedestalWidth / 2 + 0.35;
  const halfD = pedestalDepth / 2 + 0.20;
  const minBotY = labelPlateY - plateHeight * 0.5 - 0.08;
  const maxTopY = 0.03 + maxStack * stackStepY + 0.82;
  const corners = [
    new THREE.Vector3(-halfW, minBotY, -halfD),
    new THREE.Vector3(halfW, minBotY, -halfD),
    new THREE.Vector3(-halfW, minBotY, halfD),
    new THREE.Vector3(halfW, minBotY, halfD),
    new THREE.Vector3(-halfW, maxTopY, -halfD),
    new THREE.Vector3(halfW, maxTopY, -halfD),
    new THREE.Vector3(-halfW, maxTopY, halfD),
    new THREE.Vector3(halfW, maxTopY, halfD)
  ];

  // Fit directional shadow frustum tightly around the shelf (pedestal + chibis) for hero-grade shadows
  const shadowCorners = [
    new THREE.Vector3(-halfW, -pedestalHeight - 0.08, -halfD),
    new THREE.Vector3(halfW, -pedestalHeight - 0.08, -halfD),
    new THREE.Vector3(-halfW, -pedestalHeight - 0.08, halfD),
    new THREE.Vector3(halfW, -pedestalHeight - 0.08, halfD),
    new THREE.Vector3(-halfW, maxTopY, -halfD),
    new THREE.Vector3(halfW, maxTopY, -halfD),
    new THREE.Vector3(-halfW, maxTopY, halfD),
    new THREE.Vector3(halfW, maxTopY, halfD)
  ];
  keyLight.target.position.set(0, maxTopY * 0.36, 0);
  fitGraphShadowFrustum(shadowCorners);

  // Front-facing OrthographicCamera with a slight studio downward tilt (~7.5 deg)
  activeCamera = orthoCamera;
  controls.object = activeCamera;

  const baseTarget = new THREE.Vector3(0, (maxTopY + minBotY) * 0.45, 0);
  const camDist = 60;
  orthoCamera.position.copy(baseTarget).addScaledVector(frontDir, camDist);
  orthoCamera.lookAt(baseTarget);
  orthoCamera.updateMatrixWorld(true);

  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  const proj = new THREE.Vector3();
  for (const c of corners) {
    proj.copy(c).applyMatrix4(orthoCamera.matrixWorldInverse);
    if (proj.x < minX) minX = proj.x;
    if (proj.x > maxX) maxX = proj.x;
    if (proj.y < minY) minY = proj.y;
    if (proj.y > maxY) maxY = proj.y;
  }

  const cx = (minX + maxX) * 0.5;
  const cy = (minY + maxY) * 0.5;
  const camRight = new THREE.Vector3();
  const camUp = new THREE.Vector3();
  const camBack = new THREE.Vector3();
  orthoCamera.matrixWorld.extractBasis(camRight, camUp, camBack);

  const centeredTarget = baseTarget
    .clone()
    .addScaledVector(camRight, cx)
    .addScaledVector(camUp, cy);

  orthoCamera.position.copy(centeredTarget).addScaledVector(frontDir, camDist);
  orthoCamera.lookAt(centeredTarget);
  orthoCamera.zoom = 1;
  orthoCamera.updateMatrixWorld(true);

  graphFrameState = {
    spanX: (maxX - minX) * 1.06,
    spanY: (maxY - minY) * 1.08
  };
  applyGraphOrthoFrustum(window.innerWidth / window.innerHeight);

  controls.target.copy(centeredTarget);
  controls.update();

  return { root, animator };
}

async function rebuildScene() {
  clearActiveContent();
  configureShadowsForMode(currentMode);
  let built;
  if (currentMode === 'trio') {
    built = buildTrioShowcaseScene();
  } else {
    if (!cachedWeeks) {
      cachedWeeks = await loadContributionWeeks();
    }
    built = buildContributionGraphScene(cachedWeeks);
  }
  activeContent = built.root;
  activeAnimator = built.animator;
  scene.add(activeContent);
  updateHudButtons();

  // Force an immediate render and signal headless capture readiness
  renderer.render(scene, activeCamera);
  window.__RENDER_READY__ = true;
}

/**
 * Deterministic animation hook used by headless frame capture (progress in [0, 1), or null to reset).
 */
window.__SET_ANIM_PROGRESS__ = (progress) => {
  if (!activeAnimator) return;
  if (progress === null || progress === undefined) {
    activeAnimator.reset();
  } else {
    const wrapped = ((progress % 1) + 1) % 1;
    activeAnimator.update(wrapped);
  }
  renderer.render(scene, activeCamera);
};

function updateHudButtons() {
  const btnGraph = document.getElementById('btn-graph');
  const btnTrio = document.getElementById('btn-trio');
  const btnMode = document.getElementById('btn-mode');
  if (!btnGraph || !btnTrio || !btnMode) return;

  btnGraph.classList.toggle('active', currentMode === 'graph');
  btnTrio.classList.toggle('active', currentMode === 'trio');
  btnMode.textContent = `Pattern: ${currentPattern === 'layered' ? 'Layered' : 'By Level'}`;
}

document.getElementById('btn-graph')?.addEventListener('click', () => {
  currentMode = 'graph';
  rebuildScene();
});

document.getElementById('btn-trio')?.addEventListener('click', () => {
  currentMode = 'trio';
  rebuildScene();
});

document.getElementById('btn-mode')?.addEventListener('click', () => {
  currentPattern = currentPattern === 'layered' ? 'byLevel' : 'layered';
  if (currentMode === 'graph') rebuildScene();
  else updateHudButtons();
});

window.addEventListener('resize', () => {
  const aspect = window.innerWidth / window.innerHeight;
  if (activeCamera === orthoCamera) {
    applyGraphOrthoFrustum(aspect);
  } else {
    perspectiveCamera.aspect = aspect;
    perspectiveCamera.updateProjectionMatrix();
  }
  renderer.setSize(window.innerWidth, window.innerHeight);
  renderer.render(scene, activeCamera);
});

const clock = new THREE.Clock();

function animate() {
  requestAnimationFrame(animate);
  if (activeAnimator) {
    const progress = (clock.getElapsedTime() % LOOP_DURATION_SEC) / LOOP_DURATION_SEC;
    activeAnimator.update(progress);
  }
  controls.update();
  renderer.render(scene, activeCamera);
}

rebuildScene().then(() => {
  if (!isCapture) {
    animate();
  }
});
