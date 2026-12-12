import * as THREE from 'three';

function clamp(v, lo, hi) {
  return Math.max(lo, Math.min(hi, v));
}

function makeGoldMaterial() {
  return new THREE.MeshStandardMaterial({
    color: '#f8c63d',
    emissive: '#6e4506',
    emissiveIntensity: 0.18,
    roughness: 0.24,
    metalness: 0.78,
    envMapIntensity: 1.05
  });
}

function makeVelvetMaterial(vertexColors = false) {
  return new THREE.MeshStandardMaterial({
    color: vertexColors ? '#ffffff' : '#b81736',
    vertexColors,
    roughness: 0.78,
    metalness: 0.04,
    side: THREE.DoubleSide,
    envMapIntensity: 0.32
  });
}

function makeErmineMaterial() {
  return new THREE.MeshStandardMaterial({
    color: '#fafbff',
    roughness: 0.90,
    metalness: 0.0,
    envMapIntensity: 0.25
  });
}

function makeErmineSpotMaterial() {
  return new THREE.MeshStandardMaterial({
    color: '#1b1d28',
    roughness: 0.75,
    metalness: 0.0
  });
}

function makeGemMaterial(color, emissive) {
  return new THREE.MeshStandardMaterial({
    color,
    emissive,
    emissiveIntensity: 0.42,
    roughness: 0.14,
    metalness: 0.18,
    envMapIntensity: 1.1
  });
}

/**
 * Character-specific slight crown adjustment so Rin's bow and Len/Teto's ahoge stay clean.
 */
export function getCrownOffsetForCharacter(charKey) {
  if (charKey === 'rin') {
    return { y: 0.055, z: 0.065, rotX: 0.15 };
  }
  if (charKey === 'len' || charKey === 'teto') {
    return { y: 0.025, z: 0.02, rotX: 0.06 };
  }
  return { y: 0.0, z: 0.01, rotX: 0.04 };
}

/**
 * Builds a chunky plush-vinyl 3D Royal Gold Crown (earned at 50+ commits in a day).
 * Anchored in local chibi space so y = 0 sits at the head crown base (~1.265).
 */
export function buildRoyalCrown() {
  const group = new THREE.Group();
  const baseY = 1.265;

  const goldMat = makeGoldMaterial();
  const velvetMat = makeVelvetMaterial(false);
  const rubyMat = makeGemMaterial('#ff2658', '#99082b');
  const sapphireMat = makeGemMaterial('#2498ff', '#0b4599');
  const emeraldMat = makeGemMaterial('#16e095', '#066642');

  // 1. Flared golden crown base band
  const band = new THREE.Mesh(
    new THREE.CylinderGeometry(0.278, 0.228, 0.145, 32, 1, false),
    goldMat
  );
  band.position.y = baseY + 0.072;
  band.castShadow = true;
  band.receiveShadow = true;
  group.add(band);

  // Lower & upper beveled gold rim rings
  const lowerRim = new THREE.Mesh(new THREE.TorusGeometry(0.232, 0.024, 12, 32), goldMat);
  lowerRim.rotation.x = Math.PI * 0.5;
  lowerRim.position.y = baseY + 0.012;
  lowerRim.castShadow = true;
  group.add(lowerRim);

  const upperRim = new THREE.Mesh(new THREE.TorusGeometry(0.276, 0.020, 12, 32), goldMat);
  upperRim.rotation.x = Math.PI * 0.5;
  upperRim.position.y = baseY + 0.138;
  upperRim.castShadow = true;
  group.add(upperRim);

  // 2. Plush crimson velvet dome cushion nestled inside the crown
  const cushion = new THREE.Mesh(
    new THREE.SphereGeometry(0.235, 24, 16, 0, Math.PI * 2, 0, Math.PI * 0.58),
    velvetMat
  );
  cushion.scale.set(1.0, 0.72, 1.0);
  cushion.position.y = baseY + 0.10;
  cushion.castShadow = true;
  group.add(cushion);

  // 3. Five regal sculpted golden prongs (center-front peak slightly tallest)
  const prongCount = 5;
  for (let i = 0; i < prongCount; i++) {
    // Center front is angle = 0 (+Z)
    const angle = (i / prongCount) * Math.PI * 2;
    const isFront = i === 0;
    const prongH = isFront ? 0.235 : 0.185;
    const prongR = isFront ? 0.088 : 0.074;
    const rPos = 0.258;

    const prongGroup = new THREE.Group();
    prongGroup.position.set(Math.sin(angle) * rPos, baseY + 0.125, Math.cos(angle) * rPos);
    prongGroup.rotation.y = angle;
    prongGroup.rotation.x = 0.22;

    const spike = new THREE.Mesh(
      new THREE.ConeGeometry(prongR, prongH, 4),
      goldMat
    );
    spike.rotation.y = Math.PI * 0.25;
    spike.scale.set(1.0, 1.0, 0.42);
    spike.position.y = prongH * 0.46;
    spike.castShadow = true;
    prongGroup.add(spike);

    // Glossy gold pearl orb crowning each prong tip
    const pearl = new THREE.Mesh(
      new THREE.SphereGeometry(isFront ? 0.044 : 0.036, 16, 12),
      goldMat
    );
    pearl.position.y = prongH * 0.94;
    pearl.castShadow = true;
    prongGroup.add(pearl);

    group.add(prongGroup);
  }

  // 4. Jewels studded around the golden band (center ruby, flanking sapphires & emeralds)
  const gemSpecs = [
    { angle: 0, mat: rubyMat, radius: 0.044 },
    { angle: 0.78, mat: sapphireMat, radius: 0.034 },
    { angle: -0.78, mat: sapphireMat, radius: 0.034 },
    { angle: 1.58, mat: emeraldMat, radius: 0.032 },
    { angle: -1.58, mat: emeraldMat, radius: 0.032 }
  ];
  for (const g of gemSpecs) {
    const rBand = 0.262;
    const bezel = new THREE.Mesh(new THREE.TorusGeometry(g.radius * 1.04, 0.011, 10, 18), goldMat);
    bezel.position.set(Math.sin(g.angle) * rBand, baseY + 0.075, Math.cos(g.angle) * rBand);
    bezel.rotation.y = g.angle;
    group.add(bezel);

    const gem = new THREE.Mesh(new THREE.SphereGeometry(g.radius, 16, 12), g.mat);
    gem.scale.set(1.0, 1.0, 0.56);
    gem.position.set(Math.sin(g.angle) * (rBand + 0.008), baseY + 0.075, Math.cos(g.angle) * (rBand + 0.008));
    gem.rotation.y = g.angle;
    group.add(gem);
  }

  return group;
}

/**
 * Evaluates a point on the flowing royal cape shell for vertical progress t in [0..1] (top->bottom)
 * and angular progress u in [0..1] (front-right -> back -> front-left).
 */
function evalCapePoint(t, u) {
  // Angle around Y axis where 0 = +Z front, PI = -Z back
  // Sweep from front-right (+0.84 rad) around back (+PI) to front-left (2*PI - 0.84 rad)
  const frontGap = 0.78 + t * 0.20;
  const angle = frontGap + u * (Math.PI * 2 - frontGap * 2);

  const y = 0.645 - t * 0.605; // 0.645 (shoulders) -> 0.04 (hem)
  const flare = Math.pow(t, 0.82);

  // Broad majestic flare outward past the chibi body & arms so the crimson robe frames both sides
  const rx = 0.445 + flare * 0.265;
  const rz = 0.395 + flare * 0.185;

  // Soft vertical velvet drapery folds
  const backness = 0.5 - 0.5 * Math.cos(angle); // 0 front, 1 back
  const foldWave = Math.sin(u * Math.PI * 7) * (0.012 + flare * 0.032) * (0.35 + 0.65 * backness);

  const x = (rx + foldWave) * Math.sin(angle);
  // Shift cape slightly rearward at the hem so it sweeps naturally behind the shoulders
  const z = (rz + foldWave) * Math.cos(angle) - flare * 0.07;

  return { x, y, z, foldWave, backness, angle };
}

/**
 * Builds the lofted crimson velvet cape BufferGeometry with velvety fold vertex shading.
 */
function createRoyalCapeShellGeometry() {
  const tSegs = 16;
  const uSegs = 44;
  const positions = [];
  const colors = [];
  const indices = [];

  const cBase = new THREE.Color('#c8183b');
  const cShadow = new THREE.Color('#69091f');
  const cCrest = new THREE.Color('#e3294d');
  const tmp = new THREE.Color();

  for (let i = 0; i <= tSegs; i++) {
    const t = i / tSegs;
    for (let j = 0; j <= uSegs; j++) {
      const u = j / uSegs;
      const p = evalCapePoint(t, u);
      positions.push(p.x, p.y, p.z);

      const ridge = clamp(0.5 + p.foldWave * 11.5, 0, 1);
      const topShade = 1.0 - (1.0 - t) * 0.12;
      tmp.copy(cShadow).lerp(cBase, 0.35 + ridge * 0.45).lerp(cCrest, ridge * 0.32);
      tmp.multiplyScalar(topShade);
      colors.push(tmp.r, tmp.g, tmp.b);
    }
  }

  const stride = uSegs + 1;
  for (let i = 0; i < tSegs; i++) {
    for (let j = 0; j < uSegs; j++) {
      const a = i * stride + j;
      const b = (i + 1) * stride + j;
      const c = (i + 1) * stride + (j + 1);
      const d = i * stride + (j + 1);
      indices.push(a, b, c);
      indices.push(a, c, d);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

/**
 * Builds a majestic 3D Royal King's Cape / Jubah Raja (earned at 100+ commits in a day):
 * flowing crimson velvet cape with pleated flare, plush white ermine fur collar & trim with
 * black ermine spots, and gleaming twin gold clasps with a draped royal chest chain.
 */
export function buildRoyalCape() {
  const group = new THREE.Group();

  const velvetMat = makeVelvetMaterial(true);
  const ermineMat = makeErmineMaterial();
  const spotMat = makeErmineSpotMaterial();
  const goldMat = makeGoldMaterial();
  const rubyMat = makeGemMaterial('#ff2658', '#8f0a2a');

  // 1. Flowing crimson velvet cape shell
  const capeMesh = new THREE.Mesh(createRoyalCapeShellGeometry(), velvetMat);
  capeMesh.castShadow = true;
  capeMesh.receiveShadow = true;
  group.add(capeMesh);

  // 2. Fluffy white ermine fur collar/mantle wrapping around the shoulders to front lapels
  const collarPts = [];
  const collarSegs = 28;
  const collarFrontGap = 0.46; // Leaves open V-front for tie/bow while framing the upper chest
  for (let i = 0; i <= collarSegs; i++) {
    const u = i / collarSegs;
    const angle = collarFrontGap + u * (Math.PI * 2 - collarFrontGap * 2);
    const rx = 0.445;
    const rz = 0.395;
    const dip = Math.cos(angle) > 0 ? Math.cos(angle) * 0.025 : 0;
    collarPts.push(new THREE.Vector3(rx * Math.sin(angle), 0.655 - dip, rz * Math.cos(angle)));
  }
  const collarCurve = new THREE.CatmullRomCurve3(collarPts);
  const collarTube = new THREE.Mesh(
    new THREE.TubeGeometry(collarCurve, 44, 0.068, 12, false),
    ermineMat
  );
  collarTube.scale.set(1.0, 0.92, 1.0);
  collarTube.castShadow = true;
  collarTube.receiveShadow = true;
  group.add(collarTube);

  // Rounded plush end caps on the front of the ermine collar
  for (const endPt of [collarPts[0], collarPts[collarPts.length - 1]]) {
    const cap = new THREE.Mesh(new THREE.SphereGeometry(0.068, 14, 12), ermineMat);
    cap.position.copy(endPt);
    cap.scale.set(1.0, 0.92, 1.0);
    cap.castShadow = true;
    group.add(cap);
  }

  // Cute black ermine tail spots dotted along the visible front/side collar
  const spotAngles = [0.64, 0.95, 1.32, -0.64, -0.95, -1.32];
  for (const a of spotAngles) {
    const spot = new THREE.Mesh(new THREE.SphereGeometry(0.017, 10, 8), spotMat);
    spot.scale.set(0.75, 1.35, 0.55);
    spot.position.set(0.495 * Math.sin(a), 0.642, 0.445 * Math.cos(a));
    spot.rotation.y = a;
    group.add(spot);
  }

  // 3. Plush white ermine trim framing both front vertical edges and bottom hem of the cape
  for (const sideU of [0, 1]) {
    const edgePts = [];
    for (let i = 0; i <= 14; i++) {
      const t = i / 14;
      const p = evalCapePoint(t, sideU);
      edgePts.push(new THREE.Vector3(p.x, p.y, p.z));
    }
    const edgeCurve = new THREE.CatmullRomCurve3(edgePts);
    const edgeTrim = new THREE.Mesh(
      new THREE.TubeGeometry(edgeCurve, 24, 0.044, 10, false),
      ermineMat
    );
    edgeTrim.castShadow = true;
    group.add(edgeTrim);

    // Black ermine dots down each front trim so the king's robe reads unmistakably from front view
    for (const frac of [0.22, 0.44, 0.66, 0.86]) {
      const p = evalCapePoint(frac, sideU);
      const signX = sideU === 0 ? 1 : -1;
      const dot = new THREE.Mesh(new THREE.SphereGeometry(0.015, 10, 8), spotMat);
      dot.scale.set(0.7, 1.35, 0.6);
      dot.position.set(p.x + signX * 0.015, p.y, p.z + 0.036);
      group.add(dot);
    }
  }

  const hemPts = [];
  for (let j = 0; j <= 36; j++) {
    const u = j / 36;
    const p = evalCapePoint(1.0, u);
    hemPts.push(new THREE.Vector3(p.x, p.y, p.z));
  }
  const hemCurve = new THREE.CatmullRomCurve3(hemPts);
  const hemTrim = new THREE.Mesh(
    new THREE.TubeGeometry(hemCurve, 48, 0.042, 10, false),
    ermineMat
  );
  hemTrim.castShadow = true;
  group.add(hemTrim);

  // 4. Twin gleaming golden brooches + draped golden royal chain across the upper chest
  const leftClaspPos = new THREE.Vector3(-0.205, 0.632, 0.392);
  const rightClaspPos = new THREE.Vector3(0.205, 0.632, 0.392);

  for (const pos of [leftClaspPos, rightClaspPos]) {
    const brooch = new THREE.Mesh(new THREE.CylinderGeometry(0.056, 0.056, 0.024, 20), goldMat);
    brooch.rotation.x = Math.PI * 0.5;
    brooch.position.copy(pos);
    brooch.castShadow = true;
    group.add(brooch);

    const gem = new THREE.Mesh(new THREE.SphereGeometry(0.028, 14, 10), rubyMat);
    gem.scale.set(1.0, 1.0, 0.55);
    gem.position.set(pos.x, pos.y, pos.z + 0.012);
    group.add(gem);
  }

  const chainCurve = new THREE.CatmullRomCurve3([
    leftClaspPos.clone(),
    new THREE.Vector3(-0.105, 0.578, 0.412),
    new THREE.Vector3(0.0, 0.558, 0.418),
    new THREE.Vector3(0.105, 0.578, 0.412),
    rightClaspPos.clone()
  ]);
  const chainMesh = new THREE.Mesh(
    new THREE.TubeGeometry(chainCurve, 24, 0.014, 8, false),
    goldMat
  );
  chainMesh.castShadow = true;
  group.add(chainMesh);

  // Small gold beads along the royal chain for crisp highlight sparkle
  for (let i = 1; i <= 5; i++) {
    const pt = chainCurve.getPointAt(i / 6);
    const bead = new THREE.Mesh(new THREE.SphereGeometry(0.020, 10, 8), goldMat);
    bead.position.copy(pt);
    group.add(bead);
  }

  return group;
}
