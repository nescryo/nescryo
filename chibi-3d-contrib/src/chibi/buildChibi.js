import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { createBlushTexture, createEyeTexture } from './textures.js';

/**
 * Analytical Fortnite-Sprite marshmallow body surface evaluator.
 * Spans y in [BODY_Y_MIN, BODY_Y_MAX] with tall plush proportions, gently domed crown,
 * and plump rounded-squircle pillow cross-section.
 */
const BODY_Y_MIN = 0.175;
const BODY_Y_MAX = 1.265;
const BODY_Y_MID = (BODY_Y_MIN + BODY_Y_MAX) * 0.5; // 0.72
const BODY_Y_HALF = (BODY_Y_MAX - BODY_Y_MIN) * 0.5; // 0.545
const BODY_HALF_W = 0.386;
const BODY_HALF_D = 0.336;
const BODY_SQUIRCLE_E = 0.64;

function tagAnimPart(obj, part, pivot = null) {
  obj.traverse((child) => {
    if (child.isMesh) {
      child.userData.animPart = part;
      if (pivot) {
        child.userData.animPivot = pivot.clone();
      }
    }
  });
}

function clamp(v, lo, hi) {
  return Math.max(lo, Math.min(hi, v));
}

function smoothstep(edge0, edge1, x) {
  const t = clamp((x - edge0) / (edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
}

function signedPow(v, e) {
  return Math.sign(v) * Math.pow(Math.abs(v), e);
}

/**
 * Returns horizontal (rx, rz) radii of the marshmallow body at height y.
 */
function evalBodyRadii(y, expandX = 0, expandZ = expandX) {
  const u = clamp((y - BODY_Y_MID) / BODY_Y_HALF, -1, 1);
  const p = u >= 0 ? 3.25 : 3.6;
  const profile = Math.pow(Math.max(0, 1 - Math.pow(Math.abs(u), p)), 1 / p);
  const plump = 1.0 + 0.022 * Math.max(0, -u) - 0.016 * Math.max(0, u);
  return {
    rx: Math.max(0.002, BODY_HALF_W * plump * profile + expandX),
    rz: Math.max(0.002, BODY_HALF_D * plump * profile + expandZ),
    profile
  };
}

/**
 * Evaluates a point on the marshmallow body surface at height y and angle theta
 * (theta = PI/2 is +Z front, theta = 0 is +X right, theta = PI is -X left).
 */
function evalBodySurface(y, theta, expandX = 0, expandZ = expandX) {
  const { rx, rz } = evalBodyRadii(y, expandX, expandZ);
  const x = rx * signedPow(Math.cos(theta), BODY_SQUIRCLE_E);
  const z = rz * signedPow(Math.sin(theta), BODY_SQUIRCLE_E);
  return new THREE.Vector3(x, y, z);
}

/**
 * Computes outward surface normal on the marshmallow body at (y, theta).
 */
function evalBodyNormal(y, theta, expand = 0) {
  const epsY = 0.006;
  const epsT = 0.012;
  const pY1 = evalBodySurface(clamp(y + epsY, BODY_Y_MIN + 0.002, BODY_Y_MAX - 0.002), theta, expand);
  const pY0 = evalBodySurface(clamp(y - epsY, BODY_Y_MIN + 0.002, BODY_Y_MAX - 0.002), theta, expand);
  const pT1 = evalBodySurface(y, theta + epsT, expand);
  const pT0 = evalBodySurface(y, theta - epsT, expand);

  const dY = pY1.sub(pY0);
  const dT = pT1.sub(pT0);
  return new THREE.Vector3().crossVectors(dY, dT).normalize();
}

/**
 * Generic closed-perimeter lofted mesh generator.
 * Winding (a, b, c), (a, c, d) yields outward normals when i goes bottom->top and theta goes 0->2*PI.
 */
function createLoftedPerimeterGeometry(rings, thetaSegs = 60, useVertexColors = false) {
  const positions = [];
  const colors = [];
  const indices = [];
  const stride = thetaSegs + 1;

  for (let i = 0; i < rings.length; i++) {
    const ring = rings[i];
    for (let j = 0; j <= thetaSegs; j++) {
      const theta = (j / thetaSegs) * Math.PI * 2;
      const y = typeof ring.yFn === 'function' ? ring.yFn(theta) : ring.y;
      const exp = typeof ring.expandFn === 'function' ? ring.expandFn(theta) : (ring.expand || 0);
      const p = ring.pointFn
        ? ring.pointFn(theta, y, exp)
        : evalBodySurface(y, theta, exp, exp);
      positions.push(p.x, p.y, p.z);

      if (useVertexColors) {
        const c = ring.colorFn ? ring.colorFn(theta, p) : [1, 1, 1];
        colors.push(c[0], c[1], c[2]);
      }
    }
  }

  for (let i = 0; i < rings.length - 1; i++) {
    for (let j = 0; j < thetaSegs; j++) {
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
  if (useVertexColors) {
    geo.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  }
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

/**
 * Builds the plump Fortnite-Sprite marshmallow main body (head + torso) with soft analytical
 * baked contact AO under the bangs, around the eye sockets, above the collar, and beneath the skirt.
 */
function createSpriteBodyGeometry(uSegs = 40, thetaSegs = 72) {
  const rings = [];
  for (let i = 0; i <= uSegs; i++) {
    const frac = i / uSegs;
    const u = -Math.cos(frac * Math.PI);
    const y = BODY_Y_MID + u * BODY_Y_HALF;
    rings.push({
      y,
      expand: 0,
      colorFn: (theta, p) => {
        const aFront = frontAngleAbs(theta);
        const frontMask = 1 - smoothstep(0.95, 1.45, aFront);

        // Soft velvety bang hairline shadow across forehead & upper cheeks
        const centerBangDip = 0.058 * Math.exp(-Math.pow(aFront / 0.24, 2));
        const bangEdgeY = 1.055 - centerBangDip - 0.14 * smoothstep(0.55, 1.05, aFront);
        const underBangAO =
          frontMask * 0.14 * smoothstep(bangEdgeY - 0.085, bangEdgeY + 0.035, p.y);

        // Soft orbital recess shading directly around the two glossy eyes
        const eyeDistL = Math.hypot((aFront - 0.422) * 0.40, p.y - 0.876);
        const eyeSocketAO =
          frontMask * 0.10 * Math.exp(-Math.pow(eyeDistL / 0.115, 2));

        // Gentle contact AO just above the sailor collar
        const neckAO = 0.07 * Math.exp(-Math.pow((p.y - 0.695) / 0.038, 2));

        // Soft darkening on lower body tucked under the skirt
        const skirtAO = 0.22 * (1 - smoothstep(0.18, 0.38, p.y));

        const shade = clamp(1.0 - underBangAO - eyeSocketAO - neckAO - skirtAO, 0.72, 1.0);
        // Subtle warm rosy-mauve shift in shadows (matches Fortnite Miku vinyl plush shading)
        const shadowAmt = 1.0 - shade;
        return [
          shade,
          clamp(shade - shadowAmt * 0.06, 0.66, 1.0),
          clamp(shade + shadowAmt * 0.02, 0.72, 1.0)
        ];
      }
    });
  }
  return createLoftedPerimeterGeometry(rings, thetaSegs, true);
}

/**
 * Builds a plump, rounded teardrop stubby limb (Fortnite Sprite arms and feet)
 * with soft rosy paw-tip tint and subtle root contact AO.
 */
function createStubbyLimbGeometry(radiusBase = 0.076, radiusTip = 0.042, length = 0.21) {
  const pts = [];
  const segs = 16;
  for (let i = 0; i <= segs; i++) {
    const t = i / segs; // 0 = rounded tip (-Y), 1 = base (+Y)
    let r;
    let y;
    if (t < 0.28) {
      const a = (t / 0.28) * (Math.PI * 0.5);
      r = radiusTip * Math.sin(a);
      y = -length * 0.5 + radiusTip * (1 - Math.cos(a));
    } else if (t > 0.82) {
      const a = ((t - 0.82) / 0.18) * (Math.PI * 0.5);
      r = radiusBase * Math.cos(a);
      y = length * 0.5 - radiusBase * 0.42 * (1 - Math.sin(a));
    } else {
      const midT = (t - 0.28) / 0.54;
      const eased = midT * midT * (3 - 2 * midT);
      r = radiusTip + (radiusBase - radiusTip) * eased;
      y = (-length * 0.5 + radiusTip) + (length - radiusTip - radiusBase * 0.42) * midT;
    }
    pts.push(new THREE.Vector2(Math.max(0.0005, r), y));
  }
  const geo = new THREE.LatheGeometry(pts, 20);

  // Add subtle rosy plush tip gradient + soft root contact AO (just like Fortnite Miku's stubby limbs)
  const pos = geo.attributes.position;
  const colors = new Float32Array(pos.count * 3);
  const yMin = -length * 0.5;
  for (let i = 0; i < pos.count; i++) {
    const t = clamp((pos.getY(i) - yMin) / length, 0, 1);
    const tipBlush = 1 - smoothstep(0.05, 0.55, t);
    const rootAO = 1.0 - 0.16 * smoothstep(0.62, 1.0, t);
    colors[i * 3] = clamp(rootAO * (1.0 + tipBlush * 0.02), 0.72, 1.02);
    colors[i * 3 + 1] = clamp(rootAO * (1.0 - tipBlush * 0.12), 0.70, 1.0);
    colors[i * 3 + 2] = clamp(rootAO * (1.0 - tipBlush * 0.08), 0.72, 1.0);
  }
  geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  geo.computeVertexNormals();
  return geo;
}

function frontAngleAbs(theta) {
  let dFront = theta - Math.PI * 0.5;
  while (dFront > Math.PI) dFront -= Math.PI * 2;
  while (dFront < -Math.PI) dFront += Math.PI * 2;
  return Math.abs(dFront);
}

/**
 * Evaluates the tailored shirt vest bottom hem height:
 * clean around sides/back, sloping down into a crisp tailored chevron hem across the front chest.
 */
function evalShirtHemY(theta) {
  const a = frontAngleAbs(theta);
  const frontDip = 0.028 * (1 - smoothstep(0.18, 0.86, a));
  return 0.372 - frontDip;
}

/**
 * Builds the smooth fabric sailor vest wrapping snugly around the lower torso,
 * with subtle vertical princess-seam shading and soft under-collar AO.
 */
function createShirtVestGeometry() {
  const yTop = 0.678;
  const fracs = [0.0, 0.04, 0.16, 0.34, 0.54, 0.72, 0.88, 0.98, 1.0];

  const seamGroove = (theta) => {
    const a = frontAngleAbs(theta);
    // Crisp vertical tailored panel seams on left/right chest like the Fortnite Miku vest
    return Math.exp(-Math.pow((a - 0.46) / 0.048, 2));
  };

  const rings = fracs.map((f, idx) => {
    const isBottomTuck = idx === 0;
    const isTopTuck = idx === fracs.length - 1;
    const baseExp = isBottomTuck ? -0.008 : isTopTuck ? -0.004 : 0.018 + 0.003 * Math.sin(f * Math.PI);
    return {
      yFn: (theta) => {
        const y0 = evalShirtHemY(theta);
        return isBottomTuck ? y0 - 0.004 : y0 + (yTop - y0) * f;
      },
      expandFn: (theta) => {
        if (isBottomTuck || isTopTuck) return baseExp;
        return baseExp - seamGroove(theta) * 0.0035;
      },
      colorFn: (theta, p) => {
        const aFront = frontAngleAbs(theta);
        const collarEdge = evalCollarBottomY(theta);
        const distBelowCollar = collarEdge - p.y;
        const underCollarAO =
          distBelowCollar > -0.015 && distBelowCollar < 0.085
            ? 0.30 * (1 - smoothstep(-0.005, 0.085, distBelowCollar))
            : 0;
        // Soft contact shadow directly under & flanking the sculpted necktie
        const tieMaskY = smoothstep(0.32, 0.42, p.y) * (1 - smoothstep(0.60, 0.67, p.y));
        const tieWidthAtY = 0.14 + 0.16 * (1 - smoothstep(0.36, 0.62, p.y));
        const underTieAO = tieMaskY * 0.22 * (1 - smoothstep(0.04, tieWidthAtY, aFront));
        const seamAO = seamGroove(theta) * 0.18 * smoothstep(0.06, 0.25, f);
        const bottomAO = (1 - smoothstep(0.0, 0.16, f)) * 0.10;
        const s = clamp(1.0 - underCollarAO - underTieAO - seamAO - bottomAO, 0.56, 1.0);
        return [s, s, s];
      }
    };
  });

  return createLoftedPerimeterGeometry(rings, 96, true);
}

/**
 * Evaluates the tailored angular sailor V-collar lower edge height.
 * Slopes gently down from shoulders to crisp front lapel points flanking the tie,
 * then cuts sharply upward into a clear V-notch meeting the top of the tie knot.
 */
function evalCollarBottomY(theta) {
  const a = frontAngleAbs(theta);

  // Shoulders/back sit higher (0.628), sloping crisply down to lapel points at a = 0.34 (0.562),
  // then cutting sharply straight up to 0.668 at center front (a = 0).
  const cornerA = 0.34;
  if (a <= cornerA) {
    const t = 1 - a / cornerA;
    return 0.562 + t * 0.106;
  }
  const sideLift = smoothstep(cornerA, 1.25, a) * 0.066;
  return 0.562 + sideLift;
}

/**
 * Builds the sculpted sailor V-flap collar hugging the upper torso.
 */
function createSailorCollarGeometry() {
  const yTop = 0.684;
  const rings = [
    { yFn: (t) => evalCollarBottomY(t) + 0.002, expand: 0.012, colorFn: () => [0.78, 0.78, 0.80] },
    { yFn: (t) => evalCollarBottomY(t), expand: 0.032, colorFn: () => [0.98, 0.98, 0.99] },
    { yFn: (t) => evalCollarBottomY(t) + (yTop - evalCollarBottomY(t)) * 0.36, expand: 0.031, colorFn: () => [1.0, 1.0, 1.0] },
    { yFn: (t) => evalCollarBottomY(t) + (yTop - evalCollarBottomY(t)) * 0.72, expand: 0.027, colorFn: () => [0.95, 0.95, 0.97] },
    { y: yTop, expand: 0.020, colorFn: () => [0.84, 0.84, 0.87] },
    { y: yTop + 0.004, expand: -0.002, colorFn: () => [0.74, 0.74, 0.78] }
  ];
  return createLoftedPerimeterGeometry(rings, 96, true);
}

/**
 * Builds a sleek flat beveled fabric border band tracing the crisp angular V-collar edge
 * (flat stitched trim instead of a thick round pipe).
 */
function createCollarTrimGeometry() {
  const bandH = 0.016;
  const rings = [
    { yFn: (t) => evalCollarBottomY(t) - 0.001, expand: 0.020 },
    { yFn: (t) => evalCollarBottomY(t) - 0.002, expand: 0.0365 },
    { yFn: (t) => evalCollarBottomY(t) + bandH * 0.5, expand: 0.0375 },
    { yFn: (t) => evalCollarBottomY(t) + bandH, expand: 0.036 },
    { yFn: (t) => evalCollarBottomY(t) + bandH + 0.001, expand: 0.022 }
  ];
  return createLoftedPerimeterGeometry(rings, 112, false);
}

/**
 * Builds a sleek flat beveled fabric hem band hugging the tailored bottom edge of the sailor vest.
 */
function createShirtHemTrimGeometry() {
  const bandH = 0.015;
  const rings = [
    { yFn: (t) => evalShirtHemY(t) - 0.001, expand: 0.010 },
    { yFn: (t) => evalShirtHemY(t) - 0.002, expand: 0.0255 },
    { yFn: (t) => evalShirtHemY(t) + bandH * 0.5, expand: 0.0265 },
    { yFn: (t) => evalShirtHemY(t) + bandH, expand: 0.025 },
    { yFn: (t) => evalShirtHemY(t) + bandH + 0.001, expand: 0.012 }
  ];
  return createLoftedPerimeterGeometry(rings, 96, false);
}

/**
 * Evaluates a tailored flat-panel box-pleat groove (crisp recessed vertical seams,
 * clean straight panels rather than wavy ruffles).
 */
function evalPleatCrease(theta) {
  const numPleats = 12;
  const phase = ((theta - Math.PI * 0.5) * numPleats) / (Math.PI * 2);
  const frac = phase - Math.floor(phase);
  const distToSeam = Math.min(frac, 1 - frac);
  const groove = Math.exp(-Math.pow(distToSeam / 0.10, 2));
  return -groove * 0.017;
}

/**
 * Builds the straight-silhouette tailored pleated skirt with crisp vertical box-pleat grooves & AO.
 */
function createPleatedSkirtGeometry() {
  const numLevels = 8;
  const yWaist = 0.365;
  const yHem = 0.166;

  const pointAt = (theta, y, frac, extraExpand = 0) => {
    const baseRadii = evalBodyRadii(yWaist, 0.017);
    // Clean minimal flare so the skirt continues the crisp rounded-squircle silhouette
    const flare = 0.004 + frac * 0.024;
    const crease = evalPleatCrease(theta) * smoothstep(0.05, 0.55, frac);
    const rx = baseRadii.rx + flare + crease + extraExpand;
    const rz = baseRadii.rz + flare * 0.90 + crease + extraExpand;
    const x = rx * signedPow(Math.cos(theta), BODY_SQUIRCLE_E);
    const z = rz * signedPow(Math.sin(theta), BODY_SQUIRCLE_E);
    return new THREE.Vector3(x, y, z);
  };

  const rings = [];
  rings.push({
    y: yHem + 0.004,
    pointFn: (t, y) => pointAt(t, y, 1.0, -0.052),
    colorFn: () => [0.42, 0.42, 0.45]
  });

  for (let i = 0; i <= numLevels; i++) {
    const tUp = i / numLevels;
    const frac = 1 - tUp;
    const y = yHem + tUp * (yWaist - yHem);
    rings.push({
      y,
      pointFn: (theta, yy) => pointAt(theta, yy, frac, 0),
      colorFn: (theta) => {
        const crease = evalPleatCrease(theta);
        const grooveDepth = clamp(-crease / 0.017, 0, 1);
        const ao = 1.0 - grooveDepth * 0.74;
        const topShadow = 0.68 + 0.32 * (1 - smoothstep(0.58, 1.0, tUp));
        const s = ao * topShadow;
        return [s, s, s];
      }
    });
  }

  rings.push({
    y: yWaist + 0.004,
    pointFn: (t, y) => pointAt(t, y, 0.0, -0.028),
    colorFn: () => [0.68, 0.68, 0.72]
  });

  return createLoftedPerimeterGeometry(rings, 144, true);
}

/**
 * Builds the flat pleated colored hem border along the bottom of the skirt,
 * preserving the crisp dark vertical pleat slits all the way down through the trim.
 */
function createSkirtHemTrimGeometry() {
  const yWaist = 0.365;
  const yBot = 0.163;
  const yTop = 0.193;
  const baseRadii = evalBodyRadii(yWaist, 0.017);

  const makeRing = (y, frac, extraExp) => ({
    y,
    pointFn: (theta, yy) => {
      const flare = 0.004 + frac * 0.024;
      const crease = evalPleatCrease(theta) * smoothstep(0.05, 0.55, frac);
      const rx = baseRadii.rx + flare + crease + extraExp;
      const rz = baseRadii.rz + flare * 0.90 + crease + extraExp;
      return new THREE.Vector3(
        rx * signedPow(Math.cos(theta), BODY_SQUIRCLE_E),
        yy,
        rz * signedPow(Math.sin(theta), BODY_SQUIRCLE_E)
      );
    },
    colorFn: (theta) => {
      const crease = evalPleatCrease(theta);
      const grooveDepth = clamp(-crease / 0.017, 0, 1);
      const ao = 1.0 - grooveDepth * 0.56;
      return [ao, ao, ao];
    }
  });

  const rings = [
    makeRing(yBot + 0.002, 1.0, -0.010),
    makeRing(yBot, 1.0, 0.004),
    makeRing((yBot + yTop) * 0.5, 0.94, 0.0045),
    makeRing(yTop, 0.88, 0.0038),
    makeRing(yTop + 0.002, 0.88, -0.006)
  ];

  return createLoftedPerimeterGeometry(rings, 144, true);
}

/**
 * Evaluates front/back center proximity (0 at sides, 1 at dead front/back midline) for shorts rise & cuff arch.
 */
function evalShortsCenterSplit(theta) {
  const aFront = frontAngleAbs(theta);
  const aBack = Math.abs(Math.PI - aFront);
  const dCenter = Math.min(aFront, aBack);
  return Math.exp(-Math.pow(dCenter / 0.19, 2));
}

/**
 * Builds sleek tailored Fortnite-Sprite shorts (used by Kagamine Rin & Len) with a crisp
 * central rise seam and subtle upward center arch between the stubby legs.
 */
function createTailoredShortsGeometry() {
  const numLevels = 8;
  const yWaist = 0.365;
  const yHemBase = 0.168;

  const hemYAt = (theta) => yHemBase + evalShortsCenterSplit(theta) * 0.032;

  const pointAt = (theta, y, frac, extraExpand = 0) => {
    const baseRadii = evalBodyRadii(yWaist, 0.016);
    const split = evalShortsCenterSplit(theta);
    const flare = 0.003 + frac * 0.012;
    const centerSeam = -split * 0.016 * smoothstep(0.10, 0.65, frac);
    const rx = baseRadii.rx + flare + centerSeam + extraExpand;
    const rz = baseRadii.rz + flare * 0.90 + centerSeam + extraExpand;
    return new THREE.Vector3(
      rx * signedPow(Math.cos(theta), BODY_SQUIRCLE_E),
      y,
      rz * signedPow(Math.sin(theta), BODY_SQUIRCLE_E)
    );
  };

  const rings = [];
  rings.push({
    yFn: (t) => hemYAt(t) + 0.004,
    pointFn: (t, y) => pointAt(t, y, 1.0, -0.048),
    colorFn: () => [0.42, 0.42, 0.46]
  });

  for (let i = 0; i <= numLevels; i++) {
    const tUp = i / numLevels;
    const frac = 1 - tUp;
    rings.push({
      yFn: (t) => {
        const y0 = hemYAt(t);
        return y0 + tUp * (yWaist - y0);
      },
      pointFn: (theta, yy) => pointAt(theta, yy, frac, 0),
      colorFn: (theta) => {
        const split = evalShortsCenterSplit(theta);
        const seamAO = 1.0 - split * 0.48 * smoothstep(0.05, 0.55, frac);
        const topShadow = 0.68 + 0.32 * (1 - smoothstep(0.58, 1.0, tUp));
        const s = seamAO * topShadow;
        return [s, s, s];
      }
    });
  }

  rings.push({
    y: yWaist + 0.004,
    pointFn: (t, y) => pointAt(t, y, 0.0, -0.026),
    colorFn: () => [0.68, 0.68, 0.72]
  });

  return createLoftedPerimeterGeometry(rings, 128, true);
}

/**
 * Builds the flat colored cuff trim band tracing the arched bottom hem of the tailored shorts.
 */
function createShortsHemTrimGeometry() {
  const yWaist = 0.365;
  const yHemBase = 0.165;
  const bandH = 0.026;
  const baseRadii = evalBodyRadii(yWaist, 0.016);
  const hemYAt = (theta) => yHemBase + evalShortsCenterSplit(theta) * 0.032;

  const makeRing = (yOffset, frac, extraExp) => ({
    yFn: (t) => hemYAt(t) + yOffset,
    pointFn: (theta, yy) => {
      const split = evalShortsCenterSplit(theta);
      const flare = 0.003 + frac * 0.012;
      const centerSeam = -split * 0.016 * smoothstep(0.10, 0.65, frac);
      const rx = baseRadii.rx + flare + centerSeam + extraExp;
      const rz = baseRadii.rz + flare * 0.90 + centerSeam + extraExp;
      return new THREE.Vector3(
        rx * signedPow(Math.cos(theta), BODY_SQUIRCLE_E),
        yy,
        rz * signedPow(Math.sin(theta), BODY_SQUIRCLE_E)
      );
    },
    colorFn: (theta) => {
      const split = evalShortsCenterSplit(theta);
      const ao = 1.0 - split * 0.44;
      return [ao, ao, ao];
    }
  });

  const rings = [
    makeRing(0.002, 1.0, -0.010),
    makeRing(0.0, 1.0, 0.0045),
    makeRing(bandH * 0.5, 0.94, 0.0052),
    makeRing(bandH, 0.88, 0.0042),
    makeRing(bandH + 0.002, 0.88, -0.006)
  ];

  return createLoftedPerimeterGeometry(rings, 128, true);
}

/**
 * Adds a cute sculpted 3D sailor ribbon chest bow (for Kagamine Rin) nestled inside the V-collar apex.
 */
function addSailorChestBow(group, bowMat) {
  const bowGroup = new THREE.Group();
  const anchor = evalBodySurface(0.625, Math.PI * 0.5, 0.044);
  bowGroup.position.set(0, anchor.y, anchor.z);

  // Plump rounded center ribbon knot
  const knot = new THREE.Mesh(
    new RoundedBoxGeometry(0.072, 0.064, 0.040, 3, 0.014),
    bowMat
  );
  knot.castShadow = true;
  knot.receiveShadow = true;
  bowGroup.add(knot);

  // Soft puffed left & right ribbon bow loops
  const loopShape = new THREE.Shape();
  loopShape.moveTo(0.0, 0.014);
  loopShape.bezierCurveTo(0.045, 0.062, 0.118, 0.056, 0.122, 0.004);
  loopShape.bezierCurveTo(0.124, -0.048, 0.050, -0.054, 0.0, -0.014);
  loopShape.closePath();

  const loopGeo = new THREE.ExtrudeGeometry(loopShape, {
    depth: 0.022,
    bevelEnabled: true,
    bevelThickness: 0.009,
    bevelSize: 0.008,
    bevelSegments: 3,
    curveSegments: 10
  });
  loopGeo.translate(0, 0, -0.011);
  loopGeo.computeVertexNormals();

  // Cute angled V-notched ribbon tails draping down the front chest
  const tailShape = new THREE.Shape();
  tailShape.moveTo(-0.022, 0.0);
  tailShape.lineTo(0.022, 0.0);
  tailShape.lineTo(0.036, -0.148);
  tailShape.lineTo(0.0, -0.122);
  tailShape.lineTo(-0.036, -0.148);
  tailShape.closePath();

  const tailGeo = new THREE.ExtrudeGeometry(tailShape, {
    depth: 0.014,
    bevelEnabled: true,
    bevelThickness: 0.005,
    bevelSize: 0.005,
    bevelSegments: 2,
    curveSegments: 6
  });
  tailGeo.translate(0, 0, -0.007);
  tailGeo.computeVertexNormals();

  for (const side of [-1, 1]) {
    const loop = new THREE.Mesh(loopGeo, bowMat);
    loop.scale.x = side;
    loop.position.set(side * 0.018, 0.002, -0.004);
    loop.rotation.y = side * -0.22;
    loop.rotation.z = side * -0.10;
    loop.castShadow = true;
    loop.receiveShadow = true;
    bowGroup.add(loop);

    const tail = new THREE.Mesh(tailGeo, bowMat);
    tail.position.set(side * 0.028, -0.020, -0.008);
    tail.rotation.z = side * 0.24;
    tail.rotation.x = 0.06;
    tail.rotation.y = side * -0.12;
    tail.castShadow = true;
    tail.receiveShadow = true;
    bowGroup.add(tail);
  }

  group.add(bowGroup);
}

/**
 * Builds a clean trapezoidal tie knot nestled snugly inside the sailor V-collar apex.
 */
function createTieKnotGeometry() {
  const shape = new THREE.Shape();
  shape.moveTo(-0.044, 0.032);
  shape.lineTo(0.044, 0.032);
  shape.lineTo(0.030, -0.034);
  shape.lineTo(-0.030, -0.034);
  shape.closePath();

  const geo = new THREE.ExtrudeGeometry(shape, {
    depth: 0.022,
    bevelEnabled: true,
    bevelThickness: 0.009,
    bevelSize: 0.008,
    bevelSegments: 3,
    curveSegments: 6
  });
  geo.center();
  geo.computeVertexNormals();
  return geo;
}

/**
 * Builds a plump, body-hugging sculpted 3D necktie draping down from the trapezoid knot
 * and cleanly overlapping past the shirt hem onto the top of the pleated skirt.
 */
function createBodyHuggingTieGeometry() {
  const shape = new THREE.Shape();
  shape.moveTo(-0.030, 0.0);
  shape.lineTo(0.030, 0.0);
  shape.lineTo(0.088, -0.238);
  shape.lineTo(0.0, -0.312);
  shape.lineTo(-0.088, -0.238);
  shape.closePath();

  const geo = new THREE.ExtrudeGeometry(shape, {
    depth: 0.020,
    bevelEnabled: true,
    bevelThickness: 0.007,
    bevelSize: 0.007,
    bevelSegments: 3,
    curveSegments: 8
  });

  const pos = geo.attributes.position;
  const colors = new Float32Array(pos.count * 3);
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const localY = pos.getY(i);
    const z = pos.getZ(i);
    const worldY = 0.618 + localY;
    const frontSurf = evalBodySurface(clamp(worldY, 0.28, 0.68), Math.PI * 0.5, 0.032);
    // Gently lift lower blade so pointed tip cleanly clears and overlaps the vest hem + skirt top
    const bottomLift = smoothstep(-0.16, -0.31, localY) * 0.022;
    const curveBack = -x * x * 0.36;
    pos.setXYZ(i, x, worldY, frontSurf.z + z + curveBack + bottomLift);

    // Subtle shadow directly under the knot for crisp knot/blade separation
    const knotAO = 1.0 - 0.28 * (1 - smoothstep(0.0, 0.055, -localY));
    const s = clamp(knotAO, 0.72, 1.0);
    colors[i * 3] = s;
    colors[i * 3 + 1] = s;
    colors[i * 3 + 2] = s;
  }
  geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  geo.computeVertexNormals();
  return geo;
}

/**
 * Builds a smooth oval domed eyeball with distortion-free planar UVs.
 */
function createEyeDomeGeometry(rx = 0.130, ry = 0.140, depth = 0.026, radialSegs = 28, ringSegs = 7) {
  const geo = new THREE.BufferGeometry();
  const positions = [];
  const normals = [];
  const uvs = [];
  const indices = [];

  positions.push(0, 0, depth);
  normals.push(0, 0, 1);
  uvs.push(0.5, 0.5);

  for (let r = 1; r <= ringSegs; r++) {
    const frac = r / ringSegs;
    const z = depth * Math.cos(frac * Math.PI * 0.5);
    for (let s = 0; s < radialSegs; s++) {
      const theta = (s / radialSegs) * Math.PI * 2;
      const x = Math.cos(theta) * rx * frac;
      const y = Math.sin(theta) * ry * frac;
      positions.push(x, y, z);

      const nx = (x / rx) * 0.48;
      const ny = (y / ry) * 0.48;
      const nz = 1.0;
      const len = Math.hypot(nx, ny, nz);
      normals.push(nx / len, ny / len, nz / len);

      uvs.push(0.5 + x / (rx * 2), 0.5 + y / (ry * 2));
    }
  }

  for (let s = 0; s < radialSegs; s++) {
    const next = (s + 1) % radialSegs;
    indices.push(0, 1 + s, 1 + next);
  }

  for (let r = 1; r < ringSegs; r++) {
    const ringStart = 1 + (r - 1) * radialSegs;
    const nextRingStart = 1 + r * radialSegs;
    for (let s = 0; s < radialSegs; s++) {
      const next = (s + 1) % radialSegs;
      const a = ringStart + s;
      const b = ringStart + next;
      const c = nextRingStart + s;
      const d = nextRingStart + next;
      indices.push(a, c, b);
      indices.push(b, c, d);
    }
  }

  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  return geo;
}

/**
 * Builds a cute, compact, body-conforming delicate mouth curve directly on the marshmallow face.
 */
function createFaceMouthGeometry(style = 'smile') {
  const pts = [];
  const segs = 18;
  for (let i = 0; i <= segs; i++) {
    const s = (i / segs) * 2 - 1; // -1..+1
    let theta;
    let y;
    if (style === 'grin') {
      theta = Math.PI * 0.5 - s * 0.106;
      y = 0.818 + s * s * 0.036;
    } else if (style === 'smirk') {
      // Confident asymmetrical boyish grin curving playfully up on one side (Kagamine Len)
      theta = Math.PI * 0.5 - s * 0.102;
      y = 0.816 + s * 0.015 + s * s * 0.022 + Math.max(0, s) * s * 0.016;
    } else if (style === 'gentle') {
      // Calm, refined, serene slight smile (Megurine Luka)
      theta = Math.PI * 0.5 - s * 0.070;
      y = 0.823 + s * s * 0.016;
    } else if (style === 'pout') {
      theta = Math.PI * 0.5 - s * 0.088;
      y = 0.824 + s * 0.008 + Math.max(0, s) * s * 0.015;
    } else {
      // Compact cute curved Fortnite Miku smile nestled between the wider-set eyes
      theta = Math.PI * 0.5 - s * 0.088;
      y = 0.820 + s * s * 0.034;
    }
    pts.push(evalBodySurface(y, theta, 0.0038));
  }
  const curve = new THREE.CatmullRomCurve3(pts);
  const radius = style === 'gentle' ? 0.0052 : style === 'pout' ? 0.0056 : 0.0058;
  return new THREE.TubeGeometry(curve, 20, radius, 8, false);
}

/**
 * Builds a body-conforming 2D filled patch mapped directly onto the marshmallow face
 * between `yBotFn(s)` and `yTopFn(s)` for `s` in [-1, 1].
 */
function createFaceMouthPatchGeometry(halfAngle, yTopFn, yBotFn, expand = 0.0030, segs = 24) {
  const positions = [];
  const indices = [];
  for (let i = 0; i <= segs; i++) {
    const s = (i / segs) * 2 - 1;
    const theta = Math.PI * 0.5 - s * halfAngle;
    const yBot = yBotFn(s);
    const yTop = Math.max(yBot, yTopFn(s));
    const pBot = evalBodySurface(yBot, theta, expand);
    const pTop = evalBodySurface(yTop, theta, expand);
    positions.push(pBot.x, pBot.y, pBot.z);
    positions.push(pTop.x, pTop.y, pTop.z);
  }
  for (let i = 0; i < segs; i++) {
    const a = i * 2;
    const b = i * 2 + 1;
    const c = (i + 1) * 2 + 1;
    const d = (i + 1) * 2;
    indices.push(a, d, c);
    indices.push(a, c, b);
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

/**
 * Builds a complete surface-conforming open chibi mouth geometry bundle (cavity + tongue + optional teeth + outline).
 */
function createOpenMouthGeometries(style = 'openGrin') {
  const isTetoD = style === 'openGrin';
  const halfAngle = isTetoD ? 0.116 : 0.086;
  const yTopFn = isTetoD
    ? (s) => 0.845 - s * s * 0.005
    : (s) => 0.836 + s * s * 0.015;
  const yBotFn = isTetoD
    ? (s) => 0.774 + Math.pow(Math.abs(s), 2.15) * 0.066
    : (s) => 0.788 + Math.pow(Math.abs(s), 1.40) * 0.063;

  const cavity = createFaceMouthPatchGeometry(halfAngle, yTopFn, yBotFn, 0.0028, 24);

  // Cute rosy tongue crescent nestled cleanly inside the lower half of the open mouth
  const tongue = createFaceMouthPatchGeometry(
    halfAngle * 0.84,
    (s) => {
      const sFull = s * 0.84;
      const yt = yTopFn(sFull);
      const yb = yBotFn(sFull);
      const frac = isTetoD ? 0.46 : 0.56;
      const arch = Math.cos(s * Math.PI * 0.5);
      return yb + (yt - yb) * frac * Math.pow(Math.max(0, arch), 0.55);
    },
    (s) => yBotFn(s * 0.84) + 0.002,
    0.0040,
    20
  );

  // Crisp upper smile teeth bar for Teto's iconic `:D` grin
  const teeth = isTetoD
    ? createFaceMouthPatchGeometry(
        halfAngle * 0.88,
        (s) => yTopFn(s * 0.88) - 0.001,
        (s) => {
          const sFull = s * 0.88;
          const yt = yTopFn(sFull);
          const yb = yBotFn(sFull);
          return Math.max(yb + 0.004, yt - 0.0135 * Math.cos(s * Math.PI * 0.42));
        },
        0.0038,
        18
      )
    : null;

  // Closed dark lip outline tube tracing top lip left->right and bottom lip right->left
  const outlinePts = [];
  const segs = 16;
  for (let i = 0; i <= segs; i++) {
    const s = (i / segs) * 2 - 1;
    outlinePts.push(evalBodySurface(yTopFn(s), Math.PI * 0.5 - s * halfAngle, 0.0046));
  }
  for (let i = 1; i < segs; i++) {
    const s = 1 - (i / segs) * 2;
    outlinePts.push(evalBodySurface(yBotFn(s), Math.PI * 0.5 - s * halfAngle, 0.0046));
  }
  const outlineCurve = new THREE.CatmullRomCurve3(outlinePts, true);
  const outline = new THREE.TubeGeometry(outlineCurve, 44, 0.0046, 8, true);

  return { cavity, tongue, teeth, outline };
}

/**
 * Computes rich stylized Fortnite-Sprite hair vertex shading:
 * pure luminous outer curve, silky crest highlight, deep saturated crevices and undersides.
 */
function evalHairShade(point, t = 0.5, isOuter = 1.0, { tipShadeAmt = 0.26, lowShadeAmt = 0.18, warmShadow = false } = {}) {
  const crownLift = smoothstep(0.96, 1.30, point.y) * 0.08;
  const frontLift = smoothstep(-0.18, 0.34, point.z) * 0.04;
  const ridgeLift = smoothstep(0.75, 1.0, isOuter) * 0.06;
  const tipShade = smoothstep(0.42, 1.0, t) * tipShadeAmt;
  const innerAO = Math.pow(1 - clamp(isOuter, 0, 1), 1.15) * 0.54;
  const lowShade = (1 - smoothstep(0.20, 0.90, point.y)) * lowShadeAmt;
  const v = clamp(0.86 + crownLift + frontLift + ridgeLift - tipShade - innerAO - lowShade, 0.30, 1.02);
  // Keep highlights color-pure for teal/crimson/gold while subtly cooling or warming deep shadows
  const shadowShift = (1 - clamp(v, 0.30, 0.95)) * 0.04;
  if (warmShadow) {
    // Rosy-berry shadow tint so pastel sakura-pink hair stays vibrant instead of muddy grey
    return [
      clamp(v + shadowShift * 1.15, 0.32, 1.03),
      clamp(v - shadowShift * 0.75, 0.28, 1.02),
      clamp(v + shadowShift * 0.45, 0.30, 1.03)
    ];
  }
  return [clamp(v - shadowShift, 0.28, 1.02), v, clamp(v + shadowShift * 0.6, 0.30, 1.03)];
}

/**
 * Builds a sleek, chunky, sculpted anime hair ribbon (lenticular cross-section)
 * aligned radially to a reference center so bangs hug the head smoothly with crisp pointed tips.
 */
function createSculptedHairRibbon(
  points,
  widthFn,
  thicknessFn,
  {
    tubularSegments = 24,
    radialSegments = 12,
    referenceCenter = new THREE.Vector3(0, 0.88, -0.03),
    ridgeFactor = 0.22,
    shadeOptions = undefined
  } = {}
) {
  const curve = new THREE.CatmullRomCurve3(points);
  const positions = [];
  const colors = [];
  const indices = [];

  const prevN = new THREE.Vector3();
  for (let i = 0; i <= tubularSegments; i++) {
    const t = i / tubularSegments;
    const center = curve.getPointAt(t);
    const T = curve.getTangentAt(t).normalize();

    const radial = new THREE.Vector3().subVectors(center, referenceCenter);
    const proj = T.clone().multiplyScalar(radial.dot(T));
    let N = radial.sub(proj);
    if (N.lengthSq() < 1e-6) {
      N = prevN.lengthSq() > 0 ? prevN.clone() : new THREE.Vector3(0, 0, 1);
    } else {
      N.normalize();
    }
    if (i > 0 && N.dot(prevN) < 0) N.negate();
    prevN.copy(N);

    let B = new THREE.Vector3().crossVectors(T, N).normalize();
    N = new THREE.Vector3().crossVectors(B, T).normalize();

    const w = Math.max(0.0022, widthFn(t));
    const th = Math.max(0.0022, thicknessFn(t));

    for (let j = 0; j <= radialSegments; j++) {
      const v = (j / radialSegments) * Math.PI * 2;
      const cv = Math.cos(v);
      const sv = Math.sin(v);
      const outerBoost = cv > 0 ? 1 + ridgeFactor * cv * cv : 0.62;
      const nOff = th * cv * outerBoost;
      const bOff = w * sv;

      const px = center.x + N.x * nOff + B.x * bOff;
      const py = center.y + N.y * nOff + B.y * bOff;
      const pz = center.z + N.z * nOff + B.z * bOff;
      positions.push(px, py, pz);

      const shade = evalHairShade({ x: px, y: py, z: pz }, t, cv * 0.5 + 0.5, shadeOptions);
      colors.push(shade[0], shade[1], shade[2]);
    }
  }

  const stride = radialSegments + 1;
  for (let i = 0; i < tubularSegments; i++) {
    for (let j = 0; j < radialSegments; j++) {
      const a = i * stride + j;
      const b = (i + 1) * stride + j;
      const c = (i + 1) * stride + (j + 1);
      const d = i * stride + (j + 1);
      indices.push(a, d, b);
      indices.push(d, c, b);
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
 * Builds the smooth unified hair crown & back cap conforming directly to the marshmallow head.
 * Its front edge tucks HIGH behind the bang roots (y ~ 1.13) so no flat horizontal cap bar
 * ever peeks across the forehead between the sculpted bangs.
 */
function createHairCapGeometry() {
  const rings = [];
  const uSegs = 22;

  const lowerEdgeY = (theta) => {
    const frontness = Math.sin(theta); // +1 front, -1 back
    // Keep front hairline tucked high inside the bang roots; sweep down around sides & back
    const frontMask = smoothstep(-0.10, 0.68, frontness);
    return 0.46 + frontMask * 0.68;
  };

  rings.push({
    yFn: (t) => lowerEdgeY(t),
    expand: -0.010,
    colorFn: (t, p) => evalHairShade(p, 0.9, 0.15)
  });

  for (let i = 0; i <= uSegs; i++) {
    const frac = i / uSegs;
    rings.push({
      yFn: (t) => {
        const y0 = lowerEdgeY(t);
        const yMax = BODY_Y_MAX + 0.044;
        const e = Math.sin(frac * Math.PI * 0.5);
        return y0 + (yMax - y0) * e;
      },
      pointFn: (theta, y) => {
        const yTop = BODY_Y_MAX + 0.044;
        if (y <= BODY_Y_MAX - 0.02) {
          const exp = 0.032 + 0.012 * (1 - Math.sin(theta) * 0.5);
          return evalBodySurface(y, theta, exp, exp);
        }
        const domeT = clamp((y - (BODY_Y_MAX - 0.02)) / (yTop - (BODY_Y_MAX - 0.02)), 0, 1);
        const rBase = evalBodyRadii(BODY_Y_MAX - 0.02, 0.036);
        const capScale = Math.sqrt(Math.max(0, 1 - domeT * domeT));
        const x = rBase.rx * capScale * signedPow(Math.cos(theta), BODY_SQUIRCLE_E);
        const z = rBase.rz * capScale * signedPow(Math.sin(theta), BODY_SQUIRCLE_E);
        return new THREE.Vector3(x, y, z);
      },
      colorFn: (t, p) => evalHairShade(p, 1 - frac * 0.75, 0.85)
    });
  }

  return createLoftedPerimeterGeometry(rings, 60, true);
}

/**
 * Helper to generate control points directly ON the marshmallow head surface
 * (plus a tight radial lift) so bangs seal 100% flush to the skull with zero air gaps.
 * `angleFromFront` = 0 is dead center front (+Z), negative is viewer-left (-X), positive is viewer-right (+X).
 */
function makeSurfaceBangPoints(samples) {
  return samples.map(([y, angleFromFront, lift], idx) => {
    const theta = Math.PI * 0.5 - angleFromFront;
    if (idx === 0) {
      // Tuck the root point seamlessly inside the hair cap crown so zero step/notch shows on the top silhouette
      const base = evalBodySurface(BODY_Y_MAX - 0.03, theta, -0.004);
      const crownScale = clamp(1 - (y - (BODY_Y_MAX - 0.03)) / 0.09, 0.18, 0.82);
      return new THREE.Vector3(base.x * crownScale, Math.min(y, BODY_Y_MAX + 0.018), base.z * crownScale);
    }
    if (y >= BODY_Y_MAX - 0.012) {
      const base = evalBodySurface(BODY_Y_MAX - 0.015, theta, 0.014);
      const crownScale = clamp(1 - (y - (BODY_Y_MAX - 0.015)) / 0.075, 0.16, 1.0);
      return new THREE.Vector3(base.x * crownScale, y, base.z * crownScale);
    }
    return evalBodySurface(y, theta, lift);
  });
}

/**
 * Adds chunky, sculptural Fortnite-Sprite ribbon bangs computed directly from the head surface
 * with plush 3D depth, crisp creases between locks, and cheek-hugging side locks down to the collar.
 */
function addSculptedSpriteBangs(group, hairMat, style = 'miku') {
  // Each sample is [y, angleFromFront (rad: -left, +right), surfaceLift]
  const strandSpecs = [
    // 1. Center prominent plump triangular sculpted lock (hanging down crisply between the eyes)
    {
      samples: [
        [1.274, 0.01, 0.022],
        [1.195, 0.03, 0.030],
        [1.060, 0.06, 0.030],
        [0.915, 0.11, 0.020]
      ],
      w: (t) => 0.184 * Math.sin(t * Math.PI * 0.78 + 0.28) * (1 - t * 0.88),
      th: (t) => 0.072 * Math.sin(t * Math.PI * 0.75 + 0.30) * (1 - t * 0.72)
    },
    // 2. Left broad sweeping forehead lock (full plump coverage curving neatly over the left eye)
    {
      samples: [
        [1.270, -0.14, 0.022],
        [1.182, -0.34, 0.028],
        [1.048, -0.52, 0.026],
        [0.925, -0.72, 0.018]
      ],
      w: (t) => 0.198 * Math.sin(t * Math.PI * 0.78 + 0.28) * (1 - t * 0.84),
      th: (t) => 0.072 * Math.sin(t * Math.PI * 0.75 + 0.30) * (1 - t * 0.70)
    },
    // 3. Right broad companion lock (full plump coverage curving neatly over the right eye)
    {
      samples: [
        [1.268, 0.18, 0.022],
        [1.180, 0.38, 0.028],
        [1.045, 0.54, 0.026],
        [0.925, 0.68, 0.018]
      ],
      w: (t) => 0.178 * Math.sin(t * Math.PI * 0.78 + 0.28) * (1 - t * 0.84),
      th: (t) => 0.068 * Math.sin(t * Math.PI * 0.75 + 0.30) * (1 - t * 0.70)
    },
    // 4. Left outer sweeping cheek-framing side lock (seals snugly down left cheek to collar edge)
    {
      samples: [
        [1.258, -0.36, 0.018],
        [1.155, -0.76, 0.024],
        [0.985, -0.96, 0.022],
        [0.815, -1.02, 0.018],
        [0.675, -0.88, 0.014]
      ],
      w: (t) => 0.164 * Math.sin(t * Math.PI * 0.82 + 0.24) * (1 - t * 0.78),
      th: (t) => 0.068 * Math.sin(t * Math.PI * 0.80 + 0.26) * (1 - t * 0.72)
    },
    // 5. Right outer sweeping cheek-framing side lock (seals snugly down right cheek to collar edge)
    {
      samples: [
        [1.258, 0.38, 0.018],
        [1.155, 0.76, 0.024],
        [0.985, 0.96, 0.022],
        [0.815, 1.02, 0.018],
        [0.675, 0.86, 0.014]
      ],
      w: (t) => 0.168 * Math.sin(t * Math.PI * 0.82 + 0.24) * (1 - t * 0.78),
      th: (t) => 0.068 * Math.sin(t * Math.PI * 0.80 + 0.26) * (1 - t * 0.72)
    },
    // 6. Left side-seam filler lock bridging outer cheek bang smoothly into back hair cap
    {
      samples: [
        [1.232, -0.78, 0.014],
        [1.080, -1.16, 0.018],
        [0.885, -1.25, 0.016],
        [0.705, -1.20, 0.014]
      ],
      w: (t) => 0.145 * (1 - t * 0.65),
      th: (t) => 0.054 * (1 - t * 0.65)
    },
    // 7. Right side-seam filler lock bridging outer cheek bang smoothly into back hair cap
    {
      samples: [
        [1.232, 0.78, 0.014],
        [1.080, 1.16, 0.018],
        [0.885, 1.25, 0.016],
        [0.705, 1.20, 0.014]
      ],
      w: (t) => 0.145 * (1 - t * 0.65),
      th: (t) => 0.054 * (1 - t * 0.65)
    }
  ];

  if (style === 'neru') {
    // Neru's swept side-parted bangs
    strandSpecs[0].samples[2][1] = -0.08;
    strandSpecs[0].samples[3][1] = -0.22;
    strandSpecs[1].samples[3][1] = -0.82;
    strandSpecs[2].samples[3][1] = 0.48;
  } else if (style === 'teto') {
    // Teto's full, layered symmetrical bangs cleanly covering the forehead right above her ruby eyes
    strandSpecs[0].samples[1][1] = 0.0;
    strandSpecs[0].samples[2][1] = 0.0;
    strandSpecs[0].samples[3][1] = 0.01;
    strandSpecs[0].samples[3][0] = 0.935;
    strandSpecs[1].samples[1][1] = -0.26;
    strandSpecs[1].samples[2][1] = -0.38;
    strandSpecs[1].samples[3][1] = -0.48;
    strandSpecs[1].samples[3][0] = 0.935;
    strandSpecs[2].samples[1][1] = 0.26;
    strandSpecs[2].samples[2][1] = 0.38;
    strandSpecs[2].samples[3][1] = 0.48;
    strandSpecs[2].samples[3][0] = 0.935;
    // Cute inward-sweeping cheek locks leaving room for the iconic twin drills
    strandSpecs[3].samples[3] = [0.815, -0.94, 0.018];
    strandSpecs[3].samples[4] = [0.715, -0.76, 0.014];
    strandSpecs[4].samples[3] = [0.815, 0.94, 0.018];
    strandSpecs[4].samples[4] = [0.715, 0.76, 0.014];

    // Add two subtle feathered inner-side bang locks so Teto's bangs look full & classic (no wide forehead gaps)
    strandSpecs.push(
      {
        samples: [
          [1.266, -0.10, 0.020],
          [1.175, -0.18, 0.025],
          [1.045, -0.22, 0.023],
          [0.950, -0.24, 0.016]
        ],
        w: (t) => 0.118 * Math.sin(t * Math.PI * 0.8 + 0.24) * (1 - t * 0.84),
        th: (t) => 0.052 * Math.sin(t * Math.PI * 0.78 + 0.26) * (1 - t * 0.74)
      },
      {
        samples: [
          [1.266, 0.10, 0.020],
          [1.175, 0.18, 0.025],
          [1.045, 0.22, 0.023],
          [0.950, 0.24, 0.016]
        ],
        w: (t) => 0.118 * Math.sin(t * Math.PI * 0.8 + 0.24) * (1 - t * 0.84),
        th: (t) => 0.052 * Math.sin(t * Math.PI * 0.78 + 0.26) * (1 - t * 0.74)
      }
    );
  } else if (style === 'rin') {
    // Kagamine Rin's sweet slightly-parted bob bangs + plump inward-curving cheek-hugging bob locks
    strandSpecs[0].samples[2][1] = 0.09;
    strandSpecs[0].samples[3][1] = 0.18;
    strandSpecs[0].samples[3][0] = 0.935;
    strandSpecs[1].samples[2][1] = -0.44;
    strandSpecs[1].samples[3][1] = -0.58;
    strandSpecs[1].samples[3][0] = 0.93;
    strandSpecs[2].samples[2][1] = 0.44;
    strandSpecs[2].samples[3][1] = 0.58;
    strandSpecs[2].samples[3][0] = 0.93;
    // Plump curved bob side locks hugging cheeks cleanly to chin/collar level
    strandSpecs[3].samples = [
      [1.258, -0.34, 0.020],
      [1.150, -0.76, 0.032],
      [0.960, -1.00, 0.038],
      [0.775, -0.96, 0.030],
      [0.655, -0.72, 0.018]
    ];
    strandSpecs[4].samples = [
      [1.258, 0.36, 0.020],
      [1.150, 0.76, 0.032],
      [0.960, 1.00, 0.038],
      [0.775, 0.96, 0.030],
      [0.655, 0.72, 0.018]
    ];
    strandSpecs[3].w = (t) => 0.186 * Math.sin(t * Math.PI * 0.82 + 0.24) * (1 - t * 0.68);
    strandSpecs[4].w = (t) => 0.186 * Math.sin(t * Math.PI * 0.82 + 0.24) * (1 - t * 0.68);
    strandSpecs[3].th = (t) => 0.076 * Math.sin(t * Math.PI * 0.80 + 0.26) * (1 - t * 0.65);
    strandSpecs[4].th = (t) => 0.076 * Math.sin(t * Math.PI * 0.80 + 0.26) * (1 - t * 0.65);
  } else if (style === 'len') {
    // Kagamine Len's energetic swept-right spiky boyish bangs + shorter spiky cheek locks
    strandSpecs[0].samples[1][1] = -0.06;
    strandSpecs[0].samples[2][1] = -0.14;
    strandSpecs[0].samples[3][1] = -0.26;
    strandSpecs[0].samples[3][0] = 0.945;
    strandSpecs[1].samples[2][1] = -0.56;
    strandSpecs[1].samples[3][1] = -0.78;
    strandSpecs[1].samples[3][0] = 0.955;
    strandSpecs[2].samples[1][1] = 0.16;
    strandSpecs[2].samples[2][1] = 0.34;
    strandSpecs[2].samples[3][1] = 0.56;
    strandSpecs[2].samples[3][0] = 0.94;
    // Shorter boyish temple locks flaring slightly out near the headphones
    strandSpecs[3].samples = [
      [1.258, -0.36, 0.018],
      [1.155, -0.76, 0.026],
      [0.990, -0.96, 0.028],
      [0.840, -1.04, 0.032],
      [0.755, -1.10, 0.024]
    ];
    strandSpecs[4].samples = [
      [1.258, 0.38, 0.018],
      [1.155, 0.76, 0.026],
      [0.990, 0.96, 0.028],
      [0.840, 1.04, 0.032],
      [0.755, 1.10, 0.024]
    ];
    strandSpecs[3].w = (t) => 0.148 * Math.sin(t * Math.PI * 0.80 + 0.24) * (1 - t * 0.84);
    strandSpecs[4].w = (t) => 0.148 * Math.sin(t * Math.PI * 0.80 + 0.24) * (1 - t * 0.84);
    strandSpecs[5].samples[3] = [0.780, -1.24, 0.016];
    strandSpecs[6].samples[3] = [0.780, 1.24, 0.016];
  } else if (style === 'luka') {
    // Megurine Luka's lush, silky off-center parted sakura-pink bangs + graceful face-framing shoulder locks
    // 1. Main center-swept sculptural bang lock (sweeps gracefully down between the eyes)
    strandSpecs[0].samples = [
      [1.274, -0.02, 0.022],
      [1.192, 0.01, 0.030],
      [1.058, 0.05, 0.030],
      [0.920, 0.11, 0.020]
    ];
    strandSpecs[0].w = (t) => 0.180 * Math.sin(t * Math.PI * 0.78 + 0.28) * (1 - t * 0.86);
    strandSpecs[0].th = (t) => 0.070 * Math.sin(t * Math.PI * 0.75 + 0.30) * (1 - t * 0.72);

    // 2. Left broad sweeping forehead lock curving gracefully over left eye
    strandSpecs[1].samples = [
      [1.270, -0.16, 0.022],
      [1.182, -0.34, 0.028],
      [1.048, -0.50, 0.026],
      [0.928, -0.66, 0.018]
    ];
    strandSpecs[1].w = (t) => 0.194 * Math.sin(t * Math.PI * 0.78 + 0.28) * (1 - t * 0.84);
    strandSpecs[1].th = (t) => 0.070 * Math.sin(t * Math.PI * 0.75 + 0.30) * (1 - t * 0.70);

    // 3. Right broad sweeping forehead lock curving gracefully over right eye
    strandSpecs[2].samples = [
      [1.268, 0.18, 0.022],
      [1.180, 0.36, 0.028],
      [1.046, 0.52, 0.026],
      [0.928, 0.66, 0.018]
    ];
    strandSpecs[2].w = (t) => 0.188 * Math.sin(t * Math.PI * 0.78 + 0.28) * (1 - t * 0.84);
    strandSpecs[2].th = (t) => 0.068 * Math.sin(t * Math.PI * 0.75 + 0.30) * (1 - t * 0.70);

    // 4 & 5. Signature lush face-framing front locks draping gracefully over collar & upper bodice
    strandSpecs[3].samples = [
      [1.258, -0.36, 0.020],
      [1.148, -0.75, 0.026],
      [0.960, -0.92, 0.026],
      [0.755, -0.90, 0.026],
      [0.560, -0.80, 0.026],
      [0.405, -0.72, 0.022]
    ];
    strandSpecs[4].samples = [
      [1.258, 0.38, 0.020],
      [1.148, 0.75, 0.026],
      [0.960, 0.92, 0.026],
      [0.755, 0.90, 0.026],
      [0.560, 0.80, 0.026],
      [0.405, 0.72, 0.022]
    ];
    strandSpecs[3].w = (t) => 0.156 * Math.sin(t * Math.PI * 0.82 + 0.24) * (1 - t * 0.78);
    strandSpecs[4].w = (t) => 0.156 * Math.sin(t * Math.PI * 0.82 + 0.24) * (1 - t * 0.78);
    strandSpecs[3].th = (t) => 0.062 * Math.sin(t * Math.PI * 0.80 + 0.26) * (1 - t * 0.72);
    strandSpecs[4].th = (t) => 0.062 * Math.sin(t * Math.PI * 0.80 + 0.26) * (1 - t * 0.72);

    // 6 & 7. Sleek temple-to-back bridge locks tucked behind earpieces to join seamlessly into long veil
    strandSpecs[5].samples = [
      [1.242, -0.72, 0.016],
      [1.080, -1.16, 0.022],
      [0.860, -1.28, 0.024],
      [0.640, -1.28, 0.024],
      [0.440, -1.24, 0.020]
    ];
    strandSpecs[6].samples = [
      [1.242, 0.72, 0.016],
      [1.080, 1.16, 0.022],
      [0.860, 1.28, 0.024],
      [0.640, 1.28, 0.024],
      [0.440, 1.24, 0.020]
    ];
    strandSpecs[5].w = (t) => 0.155 * (1 - t * 0.65);
    strandSpecs[6].w = (t) => 0.155 * (1 - t * 0.65);
    strandSpecs[5].th = (t) => 0.056 * (1 - t * 0.65);
    strandSpecs[6].th = (t) => 0.056 * (1 - t * 0.65);

    // 8. Soft feathered left-center companion lock closing the upper forehead nicely with a delicate side part
    strandSpecs.push({
      samples: [
        [1.273, -0.05, 0.022],
        [1.188, -0.11, 0.029],
        [1.055, -0.15, 0.028],
        [0.935, -0.19, 0.019]
      ],
      w: (t) => 0.152 * Math.sin(t * Math.PI * 0.80 + 0.26) * (1 - t * 0.84),
      th: (t) => 0.064 * Math.sin(t * Math.PI * 0.78 + 0.28) * (1 - t * 0.74)
    });
  }

  const bangShadeOptions =
    style === 'luka'
      ? { tipShadeAmt: 0.18, lowShadeAmt: 0.10, warmShadow: true }
      : undefined;

  for (const spec of strandSpecs) {
    const pts = makeSurfaceBangPoints(spec.samples);
    const smoothRoot = (t) => 0.18 + 0.82 * smoothstep(0.0, 0.14, t);
    const geo = createSculptedHairRibbon(
      pts,
      (t) => spec.w(t) * smoothRoot(t),
      (t) => spec.th(t) * smoothRoot(t),
      {
        tubularSegments: 24,
        radialSegments: 12,
        referenceCenter: new THREE.Vector3(0, 0.90, -0.02),
        ridgeFactor: 0.30,
        shadeOptions: bangShadeOptions
      }
    );
    const mesh = new THREE.Mesh(geo, hairMat);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    group.add(mesh);
  }
}

/**
 * Builds a sleek multi-fluted Fortnite-Sprite twintail tucked snugly against the side/back of the body
 * and curving smoothly inward beneath the skirt like the reference.
 */
function addSleekTwintail(group, hairMat, side = 1) {
  const refCenter = new THREE.Vector3(0, 0.66, 0.16);

  const mainPts = [
    new THREE.Vector3(side * 0.34, 1.14, -0.09),
    new THREE.Vector3(side * 0.445, 0.88, -0.12),
    new THREE.Vector3(side * 0.448, 0.54, -0.14),
    new THREE.Vector3(side * 0.390, 0.28, -0.16),
    new THREE.Vector3(side * 0.255, 0.185, -0.17)
  ];
  const mainGeo = createSculptedHairRibbon(
    mainPts,
    (t) => 0.126 * Math.sin(t * Math.PI * 0.72 + 0.38) + 0.036 * (1 - t * 0.42),
    (t) => 0.084 * Math.sin(t * Math.PI * 0.72 + 0.38) + 0.024 * (1 - t * 0.42),
    {
      tubularSegments: 28,
      radialSegments: 12,
      referenceCenter: refCenter,
      ridgeFactor: 0.28
    }
  );
  const mainMesh = new THREE.Mesh(mainGeo, hairMat);
  mainMesh.castShadow = true;
  mainMesh.receiveShadow = true;
  group.add(mainMesh);

  // Outer highlight flute ridge
  const outerPts = [
    new THREE.Vector3(side * 0.370, 1.11, -0.05),
    new THREE.Vector3(side * 0.478, 0.85, -0.09),
    new THREE.Vector3(side * 0.476, 0.54, -0.11),
    new THREE.Vector3(side * 0.420, 0.31, -0.13),
    new THREE.Vector3(side * 0.315, 0.215, -0.15)
  ];
  const outerGeo = createSculptedHairRibbon(
    outerPts,
    (t) => 0.074 * Math.sin(t * Math.PI * 0.8 + 0.25) * (1 - t * 0.36),
    (t) => 0.050 * Math.sin(t * Math.PI * 0.8 + 0.25) * (1 - t * 0.40),
    {
      tubularSegments: 24,
      radialSegments: 10,
      referenceCenter: refCenter,
      ridgeFactor: 0.28
    }
  );
  const outerMesh = new THREE.Mesh(outerGeo, hairMat);
  outerMesh.castShadow = true;
  outerMesh.receiveShadow = true;
  group.add(outerMesh);

  const hairPart = side < 0 ? 'hairL' : 'hairR';
  const hairPivot = new THREE.Vector3(side * 0.348, 1.155, -0.055);
  tagAnimPart(mainMesh, hairPart, hairPivot);
  tagAnimPart(outerMesh, hairPart, hairPivot);
}

/**
 * Evaluates the smooth curved central axis of Kasane Teto's iconic twin drills
 * (anchored at the high side hair-tie, flaring crisply outward/downward into a clean tapered drill point).
 */
function createTetoDrillAxisCurve(side = 1) {
  return new THREE.CatmullRomCurve3([
    new THREE.Vector3(side * 0.352, 1.135, -0.048),
    new THREE.Vector3(side * 0.468, 0.875, -0.056),
    new THREE.Vector3(side * 0.542, 0.545, -0.046),
    new THREE.Vector3(side * 0.528, 0.210, -0.018)
  ]);
}

/**
 * Evaluates the sleek, classic conical profile of Teto's drill along t in [0, 1]
 * (snug pinch at hair tie -> smooth full upper-mid cone -> crisp sharp tapered drill point).
 */
function evalTetoDrillConeRadius(t) {
  const swell = smoothstep(0.0, 0.22, t);
  const coneTaper = Math.pow(Math.max(0, 1 - smoothstep(0.24, 1.0, t)), 0.96);
  const tipCollapse = 1 - smoothstep(0.90, 1.0, t);
  return (0.012 + 0.070 * swell * coneTaper) * (0.14 + 0.86 * tipCollapse);
}

/**
 * Builds Kasane Teto's iconic sleek conical spiral drill geometry:
 * 3.45 crisp overlapping beveled spiral tiers wrapping tightly down to a clean pointed drill tip,
 * with sleek flattened-outer band faces and deep shadowed diagonal spiral grooves.
 */
function createTwinDrillGeometry(side = 1) {
  const axisCurve = createTetoDrillAxisCurve(side);
  const turns = 3.45;
  const steps = 136;
  const radialSegs = 16;
  const positions = [];
  const colors = [];
  const indices = [];

  const refZ = new THREE.Vector3(0, 0, 1);
  const stride = radialSegs + 1;

  for (let i = 0; i <= steps; i++) {
    const s = i / steps;
    const axisPt = axisCurve.getPointAt(s);
    const axisDir = axisCurve.getTangentAt(s).normalize(); // points downward root -> tip

    const e1 = new THREE.Vector3().crossVectors(refZ, axisDir).normalize();
    const e2 = new THREE.Vector3().crossVectors(axisDir, e1).normalize();

    const angle = (s * turns * Math.PI * 2 + 0.45) * side;
    const ca = Math.cos(angle);
    const sa = Math.sin(angle);
    const nRad = e1.clone().multiplyScalar(ca).addScaledVector(e2, sa).normalize();

    const helixR = evalTetoDrillConeRadius(s);
    const center = axisPt.clone().addScaledVector(nRad, helixR);

    // Crisp shingled downward bevel so each coil edge cleanly overlaps the spiral groove below it
    const shingleTilt = 0.28;
    const wDir = axisDir.clone().addScaledVector(nRad, shingleTilt).normalize();
    const nDir = nRad.clone().addScaledVector(axisDir, -shingleTilt).normalize();

    // Sleek tight overlapping band matching helical pitch (~0.28) without puffy bulb overhang
    const rootEase = smoothstep(0.0, 0.14, s);
    const tipEase = Math.pow(Math.max(0, 1 - smoothstep(0.32, 1.0, s)), 0.88);
    const endPinch =
      Math.sin(Math.min(1, s / 0.045) * Math.PI * 0.5) *
      Math.sin(Math.min(1, (1 - s) / 0.055) * Math.PI * 0.5);

    const halfW = Math.max(0.0022, (0.042 + 0.096 * rootEase * tipEase) * endPinch);
    const thick = Math.max(0.0020, (0.015 + 0.025 * rootEase * tipEase) * endPinch);

    for (let j = 0; j <= radialSegs; j++) {
      const v = (j / radialSegs) * Math.PI * 2;
      const cv = Math.cos(v); // +1 outer band face, -1 inner core face
      const sv = Math.sin(v); // -1 upper tucked groove edge, +1 lower crisp shingle lip

      // Sleek flattened-bevel outer hair band (reads as clean conical spiral drill, not round sausage)
      const shapedCv = cv > 0 ? Math.pow(cv, 0.72) : cv * 0.58;
      // Subtle outward step toward lower edge (+sv) to accentuate the crisp overlapping spiral tier
      const lipStep = cv > 0 ? smoothstep(-0.2, 0.85, sv) * 0.22 : 0;
      const nOff = thick * (shapedCv + lipStep * cv);
      const wOff = halfW * signedPow(sv, 0.88);

      const px = center.x + nDir.x * nOff + wDir.x * wOff;
      const py = center.y + nDir.y * nOff + wDir.y * wOff;
      const pz = center.z + nDir.z * nOff + wDir.z * wOff;
      positions.push(px, py, pz);

      // Crisp deep diagonal crevice shadow tucked directly under each spiral lip
      const outerFace = cv * 0.5 + 0.5;
      const upperSeamTuck = smoothstep(-0.20, -1.0, sv) * 0.56;
      const lowerUnderLip = smoothstep(0.70, 1.0, sv) * (1 - clamp(cv, 0, 1)) * 0.34;
      const effectiveOuter = clamp(outerFace - upperSeamTuck - lowerUnderLip, 0.0, 1.0);
      const shade = evalHairShade({ x: px, y: py, z: pz }, s * 0.88, effectiveOuter);
      colors.push(shade[0], shade[1], shade[2]);
    }
  }

  for (let i = 0; i < steps; i++) {
    for (let j = 0; j < radialSegs; j++) {
      const a = i * stride + j;
      const b = (i + 1) * stride + j;
      const c = (i + 1) * stride + (j + 1);
      const d = i * stride + (j + 1);
      if (side > 0) {
        indices.push(a, b, c);
        indices.push(a, c, d);
      } else {
        indices.push(a, c, b);
        indices.push(a, d, c);
      }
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
 * Builds the shadowed tapered inner core nested tightly inside Teto's spiral drill
 * so zero light leaks through from any viewing angle.
 */
function createTetoDrillCoreGeometry(side = 1) {
  const axisCurve = createTetoDrillAxisCurve(side);
  const steps = 28;
  const radialSegs = 14;
  const positions = [];
  const colors = [];
  const indices = [];
  const refZ = new THREE.Vector3(0, 0, 1);
  const stride = radialSegs + 1;

  for (let i = 0; i <= steps; i++) {
    const s = i / steps;
    const axisPt = axisCurve.getPointAt(s);
    const axisDir = axisCurve.getTangentAt(s).normalize();
    const e1 = new THREE.Vector3().crossVectors(refZ, axisDir).normalize();
    const e2 = new THREE.Vector3().crossVectors(axisDir, e1).normalize();

    const r = Math.max(0.002, evalTetoDrillConeRadius(s) * 0.92 * Math.sin(Math.min(1, (1 - s) / 0.08) * Math.PI * 0.5));
    for (let j = 0; j <= radialSegs; j++) {
      const a = (j / radialSegs) * Math.PI * 2;
      const px = axisPt.x + (e1.x * Math.cos(a) + e2.x * Math.sin(a)) * r;
      const py = axisPt.y + (e1.y * Math.cos(a) + e2.y * Math.sin(a)) * r;
      const pz = axisPt.z + (e1.z * Math.cos(a) + e2.z * Math.sin(a)) * r;
      positions.push(px, py, pz);
      const shade = evalHairShade({ x: px, y: py, z: pz }, s, 0.22);
      colors.push(shade[0], shade[1], shade[2]);
    }
  }

  for (let i = 0; i < steps; i++) {
    for (let j = 0; j < radialSegs; j++) {
      const a = i * stride + j;
      const b = (i + 1) * stride + j;
      const c = (i + 1) * stride + (j + 1);
      const d = i * stride + (j + 1);
      indices.push(a, c, b);
      indices.push(a, d, c);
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
 * Shared reusable primitive geometries so InstancedMesh batching stays lightweight.
 */
const SHARED = {
  body: createSpriteBodyGeometry(40, 72),
  arm: createStubbyLimbGeometry(0.092, 0.052, 0.205),
  leg: createStubbyLimbGeometry(0.092, 0.052, 0.236),
  shirt: createShirtVestGeometry(),
  collar: createSailorCollarGeometry(),
  collarTrim: createCollarTrimGeometry(),
  shirtHemTrim: createShirtHemTrimGeometry(),
  skirt: createPleatedSkirtGeometry(),
  skirtTrim: createSkirtHemTrimGeometry(),
  shorts: createTailoredShortsGeometry(),
  shortsTrim: createShortsHemTrimGeometry(),
  tie: createBodyHuggingTieGeometry(),
  tieKnot: createTieKnotGeometry(),
  eyeDome: createEyeDomeGeometry(0.120, 0.125, 0.018, 28, 7),
  blush: new THREE.PlaneGeometry(0.135, 0.070),
  hairCap: createHairCapGeometry(),
  smileMouth: createFaceMouthGeometry('smile'),
  grinMouth: createFaceMouthGeometry('grin'),
  smirkMouth: createFaceMouthGeometry('smirk'),
  gentleMouth: createFaceMouthGeometry('gentle'),
  poutMouth: createFaceMouthGeometry('pout'),
  openGrinMouth: createOpenMouthGeometries('openGrin'),
  cheerfulOpenMouth: createOpenMouthGeometries('cheerfulOpen'),
  blushTexture: createBlushTexture('#ff7da6')
};

function makeSkinMaterial(color) {
  return new THREE.MeshPhysicalMaterial({
    color,
    vertexColors: true,
    roughness: 0.78,
    metalness: 0.0,
    clearcoat: 0.0,
    sheen: 0.46,
    sheenRoughness: 0.74,
    sheenColor: new THREE.Color('#ffecf3'),
    envMapIntensity: 0.28
  });
}

function makeFabricMaterial(color, roughness = 0.86, extra = {}) {
  return new THREE.MeshPhysicalMaterial({
    color,
    roughness,
    metalness: 0.0,
    clearcoat: 0.0,
    sheen: 0.24,
    sheenRoughness: 0.86,
    sheenColor: new THREE.Color('#eef4f8'),
    envMapIntensity: 0.26,
    ...extra
  });
}

function makeAccentMaterial(color, roughness = 0.64, extra = {}) {
  return new THREE.MeshPhysicalMaterial({
    color,
    roughness,
    metalness: 0.01,
    clearcoat: 0.05,
    clearcoatRoughness: 0.58,
    sheen: 0.22,
    sheenRoughness: 0.70,
    envMapIntensity: 0.34,
    ...extra
  });
}

function makeHairMaterial(color) {
  const base = new THREE.Color(color);
  const pastelSheen = base.clone().lerp(new THREE.Color('#ffffff'), 0.58);
  const softSpec = base.clone().lerp(new THREE.Color('#ffffff'), 0.45);
  return new THREE.MeshPhysicalMaterial({
    color,
    vertexColors: true,
    roughness: 0.30,
    metalness: 0.02,
    specularColor: softSpec,
    specularIntensity: 0.78,
    clearcoat: 0.28,
    clearcoatRoughness: 0.28,
    sheen: 0.68,
    sheenRoughness: 0.42,
    sheenColor: pastelSheen,
    envMapIntensity: 0.72
  });
}

/**
 * Builds the shared Fortnite-Sprite chibi base with plush proportions, tailored V-collar uniform,
 * flat-panel pleated skirt, visible stubby feet & arms, crystal jelly eyes, and sculpted ribbon bangs.
 */
function createFortniteSpriteBase({
  skinColor = '#f0dbe1',
  hairColor,
  shirtColor = '#252a34',
  collarColor = '#252a34',
  trimColor = '#eab64d',
  trimMetalness = 0.01,
  tieColor = '#eab64d',
  skirtColor = '#252a34',
  includeUniform = true,
  legMaterial = null,
  bottomStyle = 'skirt',
  neckwearStyle = 'tie',
  eyeColors,
  eyeStyle = 'classic',
  blushOpacity = 0.20,
  mouthStyle = 'smile',
  hairStyle = 'miku'
}) {
  const group = new THREE.Group();

  const skinMat = makeSkinMaterial(skinColor);
  const shirtMat = makeFabricMaterial(shirtColor, 0.86, { vertexColors: true });
  const collarMat = makeFabricMaterial(collarColor, 0.84, { vertexColors: true });
  const trimRough = trimMetalness > 0.2 ? 0.32 : 0.60;
  const trimMat = makeAccentMaterial(trimColor, trimRough, {
    metalness: trimMetalness,
    envMapIntensity: trimMetalness > 0.2 ? 0.88 : 0.34
  });
  const skirtTrimMat = makeAccentMaterial(trimColor, trimRough + 0.02, {
    vertexColors: true,
    metalness: trimMetalness,
    envMapIntensity: trimMetalness > 0.2 ? 0.88 : 0.34
  });
  const tieMat = makeAccentMaterial(tieColor, 0.68, { vertexColors: true });
  const tieKnotMat = makeAccentMaterial(tieColor, 0.66);
  const skirtMat = makeFabricMaterial(skirtColor, 0.88, { vertexColors: true });
  const hairMat = makeHairMaterial(hairColor);
  const mouthMat = new THREE.MeshStandardMaterial({ color: '#181117', roughness: 0.65 });

  // 1. Plump Marshmallow Main Body
  const body = new THREE.Mesh(SHARED.body, skinMat);
  body.castShadow = true;
  body.receiveShadow = true;
  group.add(body);

  // 2. Plump Chubby Stubby Arms emerging cleanly out of the torso sides (angled outward & down)
  for (const side of [-1, 1]) {
    const arm = new THREE.Mesh(SHARED.arm, skinMat);
    arm.position.set(side * 0.422, 0.505, 0.064);
    arm.rotation.z = side * 1.04;
    arm.rotation.y = side * -0.18;
    arm.castShadow = true;
    arm.receiveShadow = true;
    tagAnimPart(arm, side < 0 ? 'armL' : 'armR', new THREE.Vector3(side * 0.36, 0.54, 0.055));
    group.add(arm);
  }

  // 3. Cute Plump Stubby Feet clearly visible peeking out under the skirt/shorts (bottom at y = 0.0)
  for (const side of [-1, 1]) {
    const leg = new THREE.Mesh(SHARED.leg, legMaterial || skinMat);
    leg.position.set(side * 0.198, 0.118, 0.056);
    leg.rotation.z = side * 0.14;
    leg.rotation.x = 0.08;
    leg.castShadow = true;
    leg.receiveShadow = true;
    tagAnimPart(leg, side < 0 ? 'legL' : 'legR', new THREE.Vector3(side * 0.198, 0.20, 0.056));
    group.add(leg);
  }

  if (includeUniform) {
    // 4. Smooth Fabric Sailor Vest + Sleek Flat Waist Hem Band
    const shirt = new THREE.Mesh(SHARED.shirt, shirtMat);
    shirt.castShadow = true;
    shirt.receiveShadow = true;
    group.add(shirt);

    const shirtHem = new THREE.Mesh(SHARED.shirtHemTrim, trimMat);
    shirtHem.receiveShadow = true;
    group.add(shirtHem);

    // 5. Sculpted V-Flap Sailor Collar + Crisp Flat V-Border Band
    const collar = new THREE.Mesh(SHARED.collar, collarMat);
    collar.castShadow = true;
    collar.receiveShadow = true;
    group.add(collar);

    const collarTrim = new THREE.Mesh(SHARED.collarTrim, trimMat);
    collarTrim.castShadow = true;
    group.add(collarTrim);

    // 6. Sculpted Body-Hugging Necktie OR Sailor Chest Bow inside V-Notch
    if (neckwearStyle === 'bow') {
      addSailorChestBow(group, tieKnotMat);
    } else {
      const tie = new THREE.Mesh(SHARED.tie, tieMat);
      tie.castShadow = true;
      tie.receiveShadow = true;
      group.add(tie);

      const knotPos = evalBodySurface(0.642, Math.PI * 0.5, 0.040);
      const tieKnot = new THREE.Mesh(SHARED.tieKnot, tieKnotMat);
      tieKnot.position.set(0, knotPos.y, knotPos.z);
      tieKnot.rotation.x = -0.05;
      tieKnot.castShadow = true;
      group.add(tieKnot);
    }

    // 7. Straight-Silhouette Tailored Pleated Skirt OR Tailored Shorts + Hem Trim
    const lowerGeo = bottomStyle === 'shorts' ? SHARED.shorts : SHARED.skirt;
    const lowerTrimGeo = bottomStyle === 'shorts' ? SHARED.shortsTrim : SHARED.skirtTrim;

    const skirt = new THREE.Mesh(lowerGeo, skirtMat);
    skirt.castShadow = true;
    skirt.receiveShadow = true;
    group.add(skirt);

    const skirtTrim = new THREE.Mesh(lowerTrimGeo, skirtTrimMat);
    skirtTrim.castShadow = true;
    skirtTrim.receiveShadow = true;
    group.add(skirtTrim);
  }

  // 8. Crystal-Glossy Fortnite Sprite Eyes (recessed, wider-spaced, per-side style & luminous lower crescent)
  for (const side of [-1, 1]) {
    const eyeTex = createEyeTexture({ ...eyeColors, eyeStyle, side });
    const eyeMat = new THREE.MeshPhysicalMaterial({
      map: eyeTex,
      emissive: new THREE.Color('#ffffff'),
      emissiveMap: eyeTex,
      emissiveIntensity: 0.18,
      transparent: true,
      roughness: 0.04,
      metalness: 0.01,
      clearcoat: 0.96,
      clearcoatRoughness: 0.04,
      envMapIntensity: 0.32
    });

    const thetaEye = Math.PI * 0.5 - side * 0.422;
    const eyeY = 0.876;
    const eyePos = evalBodySurface(eyeY, thetaEye, -0.004);
    const eyeNorm = evalBodyNormal(eyeY, thetaEye, 0);

    const eye = new THREE.Mesh(SHARED.eyeDome, eyeMat);
    eye.position.copy(eyePos);
    eye.lookAt(eyePos.clone().add(eyeNorm));
    tagAnimPart(eye, side < 0 ? 'eyeL' : 'eyeR');
    group.add(eye);
  }

  // 9. Ultra-Soft Subtle Cheek Blush
  const blushMat = new THREE.MeshBasicMaterial({
    map: SHARED.blushTexture,
    transparent: true,
    opacity: blushOpacity,
    depthWrite: false
  });
  for (const side of [-1, 1]) {
    const thetaBlush = Math.PI * 0.5 - side * 0.62;
    const blushY = 0.785;
    const blushPos = evalBodySurface(blushY, thetaBlush, 0.004);
    const blushNorm = evalBodyNormal(blushY, thetaBlush, 0);

    const blush = new THREE.Mesh(SHARED.blush, blushMat);
    blush.position.copy(blushPos);
    blush.lookAt(blushPos.clone().add(blushNorm));
    group.add(blush);
  }

  // 10. Delicate Compact Expression Mouth (closed curve OR surface-conforming open chibi mouth)
  if (mouthStyle === 'openGrin' || mouthStyle === 'cheerfulOpen') {
    const pack = mouthStyle === 'openGrin' ? SHARED.openGrinMouth : SHARED.cheerfulOpenMouth;
    const cavityMat = new THREE.MeshStandardMaterial({
      color: mouthStyle === 'openGrin' ? '#471326' : '#59182f',
      roughness: 0.74
    });
    const tongueMat = new THREE.MeshStandardMaterial({
      color: mouthStyle === 'openGrin' ? '#f46d8c' : '#ff80a2',
      roughness: 0.66
    });
    group.add(new THREE.Mesh(pack.cavity, cavityMat));
    group.add(new THREE.Mesh(pack.tongue, tongueMat));
    if (pack.teeth) {
      const teethMat = new THREE.MeshStandardMaterial({ color: '#fff8fa', roughness: 0.45 });
      group.add(new THREE.Mesh(pack.teeth, teethMat));
    }
    group.add(new THREE.Mesh(pack.outline, mouthMat));
  } else {
    const mouthGeo =
      mouthStyle === 'grin'
        ? SHARED.grinMouth
        : mouthStyle === 'smirk'
          ? SHARED.smirkMouth
          : mouthStyle === 'gentle'
            ? SHARED.gentleMouth
            : mouthStyle === 'pout'
              ? SHARED.poutMouth
              : SHARED.smileMouth;
    const mouth = new THREE.Mesh(mouthGeo, mouthMat);
    group.add(mouth);
  }

  // 11. Smooth Unified Hair Crown & Back Volume
  const hairCap = new THREE.Mesh(SHARED.hairCap, hairMat);
  hairCap.castShadow = true;
  hairCap.receiveShadow = true;
  group.add(hairCap);

  // 12. Chunky Sculpted Ribbon Front Bangs
  addSculptedSpriteBangs(group, hairMat, hairStyle);

  return { group, hairMat, trimMat };
}

/**
 * Hatsune Miku (Fortnite Sprite style):
 * Saturated teal-mint sculpted bangs, sleek body-hugging dual twintails,
 * high black+neon-pink square hair ties, prominent glossy black headphones, and grey+cyan sailor uniform.
 */
export function buildMiku() {
  const { group, hairMat } = createFortniteSpriteBase({
    hairColor: '#18bdb6',
    shirtColor: '#8d969c',
    collarColor: '#969fa5',
    trimColor: '#1bc0b8',
    tieColor: '#159894',
    skirtColor: '#282d35',
    eyeColors: {
      irisTop: '#06858f',
      irisBottom: '#1ef0e6',
      irisGlow: '#cafffc',
      irisRim: '#06474d'
    },
    eyeStyle: 'classic',
    mouthStyle: 'smile',
    hairStyle: 'miku'
  });

  const darkGlossMat = new THREE.MeshPhysicalMaterial({
    color: '#111319',
    roughness: 0.14,
    metalness: 0.18,
    clearcoat: 0.88,
    clearcoatRoughness: 0.12,
    envMapIntensity: 1.05
  });
  const pinkNeonMat = new THREE.MeshStandardMaterial({
    color: '#ff52aa',
    emissive: '#ff2694',
    emissiveIntensity: 0.78,
    roughness: 0.22
  });
  const cyanAccentMat = new THREE.MeshStandardMaterial({
    color: '#2beae0',
    emissive: '#14c7be',
    emissiveIntensity: 0.36,
    roughness: 0.25
  });

  // Sleek body-hugging twintails + bold high square hair-ties
  for (const side of [-1, 1]) {
    addSleekTwintail(group, hairMat, side);

    const tieGroup = new THREE.Group();
    tieGroup.position.set(side * 0.348, 1.168, -0.040);
    tieGroup.rotation.z = side * -0.26;
    tieGroup.rotation.y = side * 0.18;

    const tieOuter = new THREE.Mesh(
      new RoundedBoxGeometry(0.178, 0.178, 0.068, 3, 0.016),
      darkGlossMat
    );
    tieOuter.castShadow = true;
    tieGroup.add(tieOuter);

    const tiePink = new THREE.Mesh(
      new RoundedBoxGeometry(0.144, 0.144, 0.078, 2, 0.012),
      pinkNeonMat
    );
    tieGroup.add(tiePink);

    const tieCenter = new THREE.Mesh(
      new RoundedBoxGeometry(0.106, 0.106, 0.086, 2, 0.008),
      darkGlossMat
    );
    tieGroup.add(tieCenter);

    group.add(tieGroup);
  }

  // Snug sleek glossy headphones band conforming directly over the hair crown
  const bandPts = [];
  const bandSegs = 26;
  for (let i = 0; i <= bandSegs; i++) {
    const a = (i / bandSegs) * Math.PI;
    const x = Math.cos(a) * 0.425;
    const y = 0.848 + Math.sin(a) * 0.476;
    const z = 0.074 - Math.sin(a) * 0.068;
    bandPts.push(new THREE.Vector3(x, y, z));
  }
  const bandCurve = new THREE.CatmullRomCurve3(bandPts);
  const band = new THREE.Mesh(new THREE.TubeGeometry(bandCurve, 34, 0.022, 10, false), darkGlossMat);
  band.castShadow = true;
  group.add(band);

  // Large, plump, high-gloss black oval ear cups sitting prominently on cheek sides
  for (const side of [-1, 1]) {
    const cup = new THREE.Mesh(
      new RoundedBoxGeometry(0.132, 0.248, 0.186, 5, 0.058),
      darkGlossMat
    );
    cup.position.set(side * 0.422, 0.848, 0.078);
    cup.rotation.z = side * -0.08;
    cup.rotation.y = side * -0.10;
    cup.castShadow = true;
    group.add(cup);

    const trimRing = new THREE.Mesh(
      new RoundedBoxGeometry(0.016, 0.148, 0.104, 2, 0.016),
      cyanAccentMat
    );
    trimRing.position.set(side * 0.482, 0.848, 0.076);
    trimRing.rotation.z = side * -0.08;
    trimRing.rotation.y = side * -0.10;
    group.add(trimRing);
  }

  return group;
}

/**
 * Kasane Teto (Fortnite Sprite style):
 * Rich cherry-crimson sculpted ribbon bangs, twin-drills, cute ahoge,
 * charcoal-navy + crimson V-collar uniform, and cheerful slender grin.
 */
export function buildTeto() {
  const { group, hairMat } = createFortniteSpriteBase({
    hairColor: '#d42748',
    shirtColor: '#3a404e',
    collarColor: '#484f60',
    trimColor: '#ec3a5e',
    tieColor: '#d42549',
    skirtColor: '#232833',
    eyeColors: {
      irisTop: '#8c102c',
      irisBottom: '#f73b66',
      irisGlow: '#ffccd9',
      irisRim: '#4a0818'
    },
    eyeStyle: 'playful',
    blushOpacity: 0.26,
    mouthStyle: 'openGrin',
    hairStyle: 'teto'
  });

  const bandMat = new THREE.MeshPhysicalMaterial({
    color: '#171a22',
    roughness: 0.18,
    metalness: 0.18,
    clearcoat: 0.72,
    clearcoatRoughness: 0.16
  });
  const accentMat = new THREE.MeshStandardMaterial({
    color: '#ff4f76',
    emissive: '#e0204d',
    emissiveIntensity: 0.45,
    roughness: 0.24
  });

  for (const side of [-1, 1]) {
    const drillPart = side < 0 ? 'hairL' : 'hairR';
    const drillPivot = new THREE.Vector3(side * 0.365, 1.138, -0.048);

    const drill = new THREE.Mesh(createTwinDrillGeometry(side), hairMat);
    drill.castShadow = true;
    drill.receiveShadow = true;
    tagAnimPart(drill, drillPart, drillPivot);
    group.add(drill);

    const core = new THREE.Mesh(createTetoDrillCoreGeometry(side), hairMat);
    core.castShadow = true;
    core.receiveShadow = true;
    tagAnimPart(core, drillPart, drillPivot);
    group.add(core);

    // Compact dark hair-tie ring + glowing crimson accent band cleanly anchoring the drill root
    const tieGroup = new THREE.Group();
    tieGroup.position.set(side * 0.365, 1.138, -0.048);
    tieGroup.rotation.z = side * 0.50;
    tieGroup.rotation.x = 0.14;

    const tieCuff = new THREE.Mesh(
      new THREE.CylinderGeometry(0.068, 0.074, 0.066, 18),
      bandMat
    );
    tieCuff.castShadow = true;
    tieGroup.add(tieCuff);

    const tieStripe = new THREE.Mesh(
      new THREE.CylinderGeometry(0.074, 0.076, 0.022, 18),
      accentMat
    );
    tieGroup.add(tieStripe);

    group.add(tieGroup);
  }

  // Plump sculpted signature ahoge arching cleanly off Teto's crown
  const ahoge = new THREE.Mesh(
    createSculptedHairRibbon(
      [
        new THREE.Vector3(-0.01, 1.292, 0.02),
        new THREE.Vector3(0.025, 1.405, 0.045),
        new THREE.Vector3(0.105, 1.425, 0.062),
        new THREE.Vector3(0.155, 1.355, 0.070)
      ],
      (t) => 0.048 * Math.sin(t * Math.PI * 0.78 + 0.22) * (1 - t * 0.72),
      (t) => 0.036 * Math.sin(t * Math.PI * 0.78 + 0.22) * (1 - t * 0.74),
      {
        tubularSegments: 18,
        radialSegments: 10,
        referenceCenter: new THREE.Vector3(0.05, 1.22, 0.02),
        ridgeFactor: 0.24
      }
    ),
    hairMat
  );
  ahoge.castShadow = true;
  ahoge.receiveShadow = true;
  tagAnimPart(ahoge, 'accentTop', new THREE.Vector3(-0.01, 1.292, 0.02));
  group.add(ahoge);

  return group;
}

/**
 * Akita Neru (Fortnite Sprite style):
 * Vibrant golden-yellow asymmetrical ribbon bangs, sleek body-hugging single side-ponytail,
 * black hairclip, tsundere smirk, and tiny glowing flip-phone prop.
 */
export function buildNeru() {
  const { group, hairMat } = createFortniteSpriteBase({
    hairColor: '#f2ba1e',
    shirtColor: '#353946',
    collarColor: '#434857',
    trimColor: '#f7c52e',
    tieColor: '#e6ac10',
    skirtColor: '#20242e',
    eyeColors: {
      irisTop: '#9c6208',
      irisBottom: '#f9be20',
      irisGlow: '#fff5b8',
      irisRim: '#573504'
    },
    eyeStyle: 'tsundere',
    blushOpacity: 0.14,
    mouthStyle: 'pout',
    hairStyle: 'neru'
  });

  const darkGlossMat = new THREE.MeshPhysicalMaterial({
    color: '#171a22',
    roughness: 0.18,
    metalness: 0.16,
    clearcoat: 0.72
  });
  const phoneScreenMat = new THREE.MeshStandardMaterial({
    color: '#67e8f9',
    emissive: '#38bdf8',
    emissiveIntensity: 0.62,
    roughness: 0.2
  });

  // Sleek single side-ponytail on viewer's right (character's left)
  addSleekTwintail(group, hairMat, 1);

  const hairTie = new THREE.Mesh(
    new RoundedBoxGeometry(0.154, 0.154, 0.064, 3, 0.018),
    darkGlossMat
  );
  hairTie.position.set(0.348, 1.162, -0.044);
  hairTie.rotation.z = -0.26;
  hairTie.rotation.y = 0.18;
  group.add(hairTie);

  // Signature black hairclip resting cleanly ON TOP of left bangs
  const clipPos = evalBodySurface(1.092, Math.PI * 0.5 + 0.56, 0.066);
  const clipNorm = evalBodyNormal(1.092, Math.PI * 0.5 + 0.56, 0);
  const clip = new THREE.Mesh(
    new RoundedBoxGeometry(0.118, 0.026, 0.024, 2, 0.008),
    darkGlossMat
  );
  clip.position.copy(clipPos);
  clip.lookAt(clipPos.clone().add(clipNorm));
  clip.rotateZ(0.24);
  group.add(clip);

  // Tiny signature phone held by Neru's right stubby arm
  const phoneGroup = new THREE.Group();
  phoneGroup.position.set(-0.512, 0.500, 0.165);
  phoneGroup.rotation.y = 0.36;
  phoneGroup.rotation.z = 0.20;

  const phoneBody = new THREE.Mesh(
    new RoundedBoxGeometry(0.084, 0.138, 0.022, 2, 0.006),
    darkGlossMat
  );
  phoneBody.castShadow = true;
  phoneGroup.add(phoneBody);

  const phoneScreen = new THREE.Mesh(new THREE.PlaneGeometry(0.064, 0.098), phoneScreenMat);
  phoneScreen.position.z = 0.012;
  phoneGroup.add(phoneScreen);

  tagAnimPart(phoneGroup, 'armL', new THREE.Vector3(-0.36, 0.54, 0.055));
  group.add(phoneGroup);

  return group;
}

/**
 * Kagamine Rin (Fortnite Sprite style):
 * Bright sunny lemon-blonde chin-length bob hair, iconic oversized white ribbon headband bow,
 * 4 crisp white bang hairpins, white sailor top with charcoal collar + yellow chest bow,
 * tailored black shorts with yellow cuff trim, and vivid sky-blue eyes.
 */
export function buildRin() {
  const { group, hairMat } = createFortniteSpriteBase({
    hairColor: '#ffd438',
    shirtColor: '#f0f3f8',
    collarColor: '#2c3240',
    trimColor: '#ffcb28',
    tieColor: '#ffb718',
    skirtColor: '#212632',
    bottomStyle: 'shorts',
    neckwearStyle: 'bow',
    eyeColors: {
      irisTop: '#0b6fd4',
      irisBottom: '#35c6ff',
      irisGlow: '#d2f7ff',
      irisRim: '#063a73'
    },
    eyeStyle: 'cheerful',
    blushOpacity: 0.30,
    mouthStyle: 'cheerfulOpen',
    hairStyle: 'rin'
  });

  const whiteRibbonMat = new THREE.MeshPhysicalMaterial({
    color: '#f7f9fc',
    vertexColors: true,
    roughness: 0.42,
    metalness: 0.0,
    clearcoat: 0.14,
    clearcoatRoughness: 0.36,
    sheen: 0.52,
    sheenRoughness: 0.55,
    sheenColor: new THREE.Color('#ffffff'),
    envMapIntensity: 0.48
  });

  const whiteGlossMat = new THREE.MeshPhysicalMaterial({
    color: '#f4f6fa',
    roughness: 0.16,
    metalness: 0.06,
    clearcoat: 0.82,
    clearcoatRoughness: 0.14,
    envMapIntensity: 0.85
  });

  const yellowGlowMat = new THREE.MeshStandardMaterial({
    color: '#ffd22e',
    emissive: '#f59e0b',
    emissiveIntensity: 0.36,
    roughness: 0.25
  });

  // 1. Plump rounded bob back-side hair flares hugging smoothly around the cheeks & jawline
  const bobRef = new THREE.Vector3(0, 0.84, 0.04);
  for (const side of [-1, 1]) {
    const bobPts = [
      new THREE.Vector3(side * 0.33, 1.16, -0.06),
      new THREE.Vector3(side * 0.435, 0.96, -0.05),
      new THREE.Vector3(side * 0.448, 0.77, -0.02),
      new THREE.Vector3(side * 0.382, 0.64, 0.04)
    ];
    const bobGeo = createSculptedHairRibbon(
      bobPts,
      (t) => 0.145 * Math.sin(t * Math.PI * 0.78 + 0.30) + 0.026 * (1 - t * 0.45),
      (t) => 0.072 * Math.sin(t * Math.PI * 0.78 + 0.30) + 0.016 * (1 - t * 0.45),
      {
        tubularSegments: 22,
        radialSegments: 12,
        referenceCenter: bobRef,
        ridgeFactor: 0.26
      }
    );
    const bobMesh = new THREE.Mesh(bobGeo, hairMat);
    bobMesh.castShadow = true;
    bobMesh.receiveShadow = true;
    group.add(bobMesh);
  }

  // 2. Sleek white headband arcing snugly over Rin's crown
  const hbPts = [];
  const hbSegs = 24;
  for (let i = 0; i <= hbSegs; i++) {
    const a = (i / hbSegs) * Math.PI;
    hbPts.push(
      new THREE.Vector3(
        Math.cos(a) * 0.420,
        0.875 + Math.sin(a) * 0.448,
        0.045 - Math.sin(a) * 0.065
      )
    );
  }
  const headband = new THREE.Mesh(
    new THREE.TubeGeometry(new THREE.CatmullRomCurve3(hbPts), 30, 0.018, 10, false),
    whiteGlossMat
  );
  headband.castShadow = true;
  group.add(headband);

  // 3. Iconic oversized sculpted white ribbon bow hugging the crown of Rin's head
  const bowGroup = new THREE.Group();
  bowGroup.position.set(0.0, 1.298, 0.010);
  bowGroup.rotation.x = -0.14;

  // Classic wide trapezoidal folded ribbon loop (reads clearly as a fabric ribbon bow, not bunny ears)
  const bigLoopShape = new THREE.Shape();
  bigLoopShape.moveTo(0.0, 0.022);
  bigLoopShape.bezierCurveTo(0.085, 0.095, 0.245, 0.145, 0.315, 0.118);
  bigLoopShape.bezierCurveTo(0.352, 0.098, 0.355, -0.055, 0.308, -0.088);
  bigLoopShape.bezierCurveTo(0.235, -0.112, 0.092, -0.068, 0.0, -0.022);
  bigLoopShape.closePath();

  const bigLoopGeo = new THREE.ExtrudeGeometry(bigLoopShape, {
    depth: 0.052,
    bevelEnabled: true,
    bevelThickness: 0.022,
    bevelSize: 0.018,
    bevelSegments: 4,
    curveSegments: 14
  });
  bigLoopGeo.translate(0, 0, -0.026);
  const lpPos = bigLoopGeo.attributes.position;
  const lpCol = new Float32Array(lpPos.count * 3);
  for (let i = 0; i < lpPos.count; i++) {
    const lx = lpPos.getX(i);
    const ly = lpPos.getY(i);
    const lz = lpPos.getZ(i);
    // Gentle backward drape around crown + crisp center fabric fold crease
    const curveBack = -lx * lx * 0.48;
    const pinchFold = Math.exp(-Math.pow(ly / 0.032, 2)) * (1 - smoothstep(0.02, 0.24, lx)) * 0.020;
    lpPos.setZ(i, lz + curveBack - Math.sign(lz || 1) * pinchFold);

    const knotAO = 1.0 - 0.26 * (1 - smoothstep(0.0, 0.14, lx));
    const creaseAO = 1.0 - 0.18 * Math.exp(-Math.pow(ly / 0.028, 2)) * (1 - smoothstep(0.04, 0.26, lx));
    const s = clamp(knotAO * creaseAO, 0.68, 1.0);
    lpCol[i * 3] = s * 0.98;
    lpCol[i * 3 + 1] = s * 0.99;
    lpCol[i * 3 + 2] = clamp(s * 1.02, 0.68, 1.0);
  }
  bigLoopGeo.setAttribute('color', new THREE.BufferAttribute(lpCol, 3));
  bigLoopGeo.computeVertexNormals();

  const bigKnotGeo = new RoundedBoxGeometry(0.112, 0.088, 0.082, 4, 0.022);
  const knCol = new Float32Array(bigKnotGeo.attributes.position.count * 3).fill(0.94);
  bigKnotGeo.setAttribute('color', new THREE.BufferAttribute(knCol, 3));
  const bigKnot = new THREE.Mesh(bigKnotGeo, whiteRibbonMat);
  bigKnot.castShadow = true;
  bigKnot.receiveShadow = true;
  bowGroup.add(bigKnot);

  for (const side of [-1, 1]) {
    const loop = new THREE.Mesh(bigLoopGeo, whiteRibbonMat);
    loop.scale.x = side;
    loop.position.set(side * 0.022, 0.008, -0.004);
    loop.rotation.z = side * 0.08;
    loop.rotation.y = side * -0.18;
    loop.castShadow = true;
    loop.receiveShadow = true;
    tagAnimPart(loop, side < 0 ? 'hairL' : 'hairR', new THREE.Vector3(side * 0.025, 1.306, 0.006));
    bowGroup.add(loop);
  }

  group.add(bowGroup);

  // 4. Signature 4 white hairpins (two crisp parallel pairs) sitting clearly on top of Rin's left bang
  const pinOffsets = [
    { y: 1.135, a: 0.36, rot: 0.24 },
    { y: 1.102, a: 0.42, rot: 0.24 },
    { y: 1.064, a: 0.49, rot: 0.20 },
    { y: 1.032, a: 0.55, rot: 0.20 }
  ];
  const pinGeo = new RoundedBoxGeometry(0.094, 0.018, 0.020, 2, 0.006);
  for (const p of pinOffsets) {
    const theta = Math.PI * 0.5 + p.a;
    const pos = evalBodySurface(p.y, theta, 0.086);
    const norm = evalBodyNormal(p.y, theta, 0);
    const pin = new THREE.Mesh(pinGeo, whiteGlossMat);
    pin.position.copy(pos);
    pin.lookAt(pos.clone().add(norm));
    pin.rotateZ(p.rot);
    pin.castShadow = true;
    group.add(pin);
  }

  // 5. Sleek compact white + yellow ear-pieces tucked neatly on the sides of the headband
  for (const side of [-1, 1]) {
    const earPiece = new THREE.Mesh(
      new RoundedBoxGeometry(0.082, 0.168, 0.132, 4, 0.036),
      whiteGlossMat
    );
    earPiece.position.set(side * 0.428, 0.875, 0.048);
    earPiece.rotation.z = side * -0.08;
    earPiece.castShadow = true;
    group.add(earPiece);

    const accent = new THREE.Mesh(
      new RoundedBoxGeometry(0.016, 0.088, 0.068, 2, 0.014),
      yellowGlowMat
    );
    accent.position.set(side * 0.466, 0.875, 0.048);
    accent.rotation.z = side * -0.08;
    group.add(accent);
  }

  return group;
}

/**
 * Kagamine Len (Fortnite Sprite style):
 * Bright sunny lemon-blonde spiky boyish hair with crown spikes & iconic short spiky back ponytail,
 * sleek glossy white + yellow headphones, white sailor top with charcoal collar & yellow necktie,
 * tailored black shorts with yellow cuff trim, and vivid sky-blue eyes.
 */
export function buildLen() {
  const { group, hairMat } = createFortniteSpriteBase({
    hairColor: '#ffce2b',
    shirtColor: '#eef2f8',
    collarColor: '#2b313f',
    trimColor: '#ffca28',
    tieColor: '#ffbe18',
    skirtColor: '#212632',
    bottomStyle: 'shorts',
    neckwearStyle: 'tie',
    eyeColors: {
      irisTop: '#0b6fd4',
      irisBottom: '#35c6ff',
      irisGlow: '#d2f7ff',
      irisRim: '#063a73'
    },
    eyeStyle: 'cool',
    blushOpacity: 0.14,
    mouthStyle: 'smirk',
    hairStyle: 'len'
  });

  const whiteGlossMat = new THREE.MeshPhysicalMaterial({
    color: '#f4f6fa',
    roughness: 0.14,
    metalness: 0.08,
    clearcoat: 0.88,
    clearcoatRoughness: 0.12,
    envMapIntensity: 0.92
  });
  const darkBandMat = new THREE.MeshPhysicalMaterial({
    color: '#1b1f29',
    roughness: 0.24,
    metalness: 0.16,
    clearcoat: 0.55
  });
  const yellowAccentMat = new THREE.MeshStandardMaterial({
    color: '#ffd42e',
    emissive: '#f59e0b',
    emissiveIntensity: 0.46,
    roughness: 0.22
  });

  // 1. Iconic energetic spiky crown cowlicks & dynamic side hair spikes
  const spikeSpecs = [
    // Prominent top-right swept cowlick spike
    {
      pts: [
        new THREE.Vector3(0.02, 1.275, 0.02),
        new THREE.Vector3(0.11, 1.385, 0.03),
        new THREE.Vector3(0.245, 1.410, 0.02)
      ],
      w: (t) => 0.094 * Math.sin(t * Math.PI * 0.78 + 0.24) * (1 - t * 0.84),
      th: (t) => 0.056 * Math.sin(t * Math.PI * 0.78 + 0.24) * (1 - t * 0.82),
      ref: new THREE.Vector3(0.04, 1.15, 0.0)
    },
    // Companion upper-left spiky crest lock
    {
      pts: [
        new THREE.Vector3(-0.04, 1.275, 0.01),
        new THREE.Vector3(-0.14, 1.368, 0.00),
        new THREE.Vector3(-0.265, 1.362, -0.02)
      ],
      w: (t) => 0.084 * Math.sin(t * Math.PI * 0.78 + 0.24) * (1 - t * 0.86),
      th: (t) => 0.048 * Math.sin(t * Math.PI * 0.78 + 0.24) * (1 - t * 0.84),
      ref: new THREE.Vector3(-0.04, 1.15, 0.0)
    },
    // Secondary back-top energetic spike
    {
      pts: [
        new THREE.Vector3(0.06, 1.268, -0.07),
        new THREE.Vector3(0.18, 1.362, -0.11),
        new THREE.Vector3(0.325, 1.345, -0.14)
      ],
      w: (t) => 0.082 * Math.sin(t * Math.PI * 0.78 + 0.24) * (1 - t * 0.85),
      th: (t) => 0.046 * Math.sin(t * Math.PI * 0.78 + 0.24) * (1 - t * 0.85),
      ref: new THREE.Vector3(0.04, 1.12, -0.06)
    },
    // Left outward playful hair spike below ear cup
    {
      pts: [
        new THREE.Vector3(-0.35, 0.88, -0.10),
        new THREE.Vector3(-0.46, 0.78, -0.12),
        new THREE.Vector3(-0.525, 0.68, -0.12)
      ],
      w: (t) => 0.078 * (1 - t * 0.86),
      th: (t) => 0.046 * (1 - t * 0.86),
      ref: new THREE.Vector3(-0.20, 0.82, -0.06)
    },
    // Right outward playful hair spike below ear cup
    {
      pts: [
        new THREE.Vector3(0.35, 0.88, -0.10),
        new THREE.Vector3(0.46, 0.78, -0.12),
        new THREE.Vector3(0.525, 0.68, -0.12)
      ],
      w: (t) => 0.078 * (1 - t * 0.86),
      th: (t) => 0.046 * (1 - t * 0.86),
      ref: new THREE.Vector3(0.20, 0.82, -0.06)
    }
  ];

  for (let idx = 0; idx < spikeSpecs.length; idx++) {
    const sp = spikeSpecs[idx];
    const geo = createSculptedHairRibbon(sp.pts, sp.w, sp.th, {
      tubularSegments: 16,
      radialSegments: 10,
      referenceCenter: sp.ref,
      ridgeFactor: 0.30
    });
    const mesh = new THREE.Mesh(geo, hairMat);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    if (idx < 3) {
      tagAnimPart(mesh, 'accentTop', new THREE.Vector3(0.0, 1.272, 0.01));
    }
    group.add(mesh);
  }

  // 2. Iconic short spiky back ponytail bound with a sleek dark band (peeks clearly out on right silhouette)
  const ponyBase = new THREE.Vector3(0.24, 0.78, -0.31);
  const ponyCuff = new THREE.Mesh(
    new THREE.CylinderGeometry(0.056, 0.062, 0.048, 16),
    darkBandMat
  );
  ponyCuff.position.copy(ponyBase);
  ponyCuff.rotation.x = 1.15;
  ponyCuff.rotation.z = -0.58;
  group.add(ponyCuff);

  const ponyTufts = [
    [
      ponyBase.clone(),
      new THREE.Vector3(0.40, 0.77, -0.34),
      new THREE.Vector3(0.56, 0.71, -0.32)
    ],
    [
      ponyBase.clone(),
      new THREE.Vector3(0.38, 0.66, -0.36),
      new THREE.Vector3(0.51, 0.54, -0.34)
    ],
    [
      ponyBase.clone(),
      new THREE.Vector3(0.26, 0.64, -0.41),
      new THREE.Vector3(0.32, 0.50, -0.42)
    ]
  ];
  for (const pts of ponyTufts) {
    const tuftGeo = createSculptedHairRibbon(
      pts,
      (t) => 0.088 * Math.sin(t * Math.PI * 0.78 + 0.25) * (1 - t * 0.82),
      (t) => 0.056 * Math.sin(t * Math.PI * 0.78 + 0.25) * (1 - t * 0.82),
      {
        tubularSegments: 14,
        radialSegments: 10,
        referenceCenter: new THREE.Vector3(0.04, 0.74, -0.24),
        ridgeFactor: 0.28
      }
    );
    const tuftMesh = new THREE.Mesh(tuftGeo, hairMat);
    tuftMesh.castShadow = true;
    tuftMesh.receiveShadow = true;
    tagAnimPart(tuftMesh, 'hairR', ponyBase);
    group.add(tuftMesh);
  }

  // 3. Sleek glossy white & yellow futuristic headphones (distinct from Miku's black headphones)
  const bandPts = [];
  const bandSegs = 26;
  for (let i = 0; i <= bandSegs; i++) {
    const a = (i / bandSegs) * Math.PI;
    bandPts.push(
      new THREE.Vector3(
        Math.cos(a) * 0.425,
        0.848 + Math.sin(a) * 0.470,
        0.070 - Math.sin(a) * 0.068
      )
    );
  }
  const band = new THREE.Mesh(
    new THREE.TubeGeometry(new THREE.CatmullRomCurve3(bandPts), 34, 0.022, 10, false),
    whiteGlossMat
  );
  band.castShadow = true;
  group.add(band);

  for (const side of [-1, 1]) {
    const cup = new THREE.Mesh(
      new RoundedBoxGeometry(0.128, 0.236, 0.178, 5, 0.054),
      whiteGlossMat
    );
    cup.position.set(side * 0.422, 0.848, 0.072);
    cup.rotation.z = side * -0.08;
    cup.rotation.y = side * -0.10;
    cup.castShadow = true;
    group.add(cup);

    const trimRing = new THREE.Mesh(
      new RoundedBoxGeometry(0.018, 0.138, 0.098, 2, 0.016),
      yellowAccentMat
    );
    trimRing.position.set(side * 0.482, 0.848, 0.070);
    trimRing.rotation.z = side * -0.08;
    trimRing.rotation.y = side * -0.10;
    group.add(trimRing);
  }

  return group;
}

/**
 * Builds Megurine Luka's sleek sleeveless black mock-neck bodice (NO sailor V-collar)
 * with subtle contoured waist shaping and clean collar AO.
 */
function createLukaBodiceGeometry() {
  const yBot = 0.362;
  const yTop = 0.692;
  const fracs = [0.0, 0.05, 0.20, 0.45, 0.72, 0.92, 1.0];
  const rings = fracs.map((f, idx) => {
    const isEnd = idx === 0 || idx === fracs.length - 1;
    const exp = isEnd ? -0.005 : 0.019 + 0.003 * Math.sin(f * Math.PI);
    return {
      y: yBot + (yTop - yBot) * f,
      expand: exp,
      colorFn: (theta) => {
        const aFront = frontAngleAbs(theta);
        const topAO = 0.88 + 0.12 * (1 - smoothstep(0.78, 1.0, f));
        const bottomAO = 0.84 + 0.16 * smoothstep(0.0, 0.20, f);
        const waistContour = 1.0 - 0.08 * Math.exp(-Math.pow((aFront - 0.52) / 0.14, 2));
        const s = clamp(topAO * bottomAO * waistContour, 0.70, 1.0);
        return [s, s, s];
      }
    };
  });
  return createLoftedPerimeterGeometry(rings, 96, true);
}

/**
 * Builds Megurine Luka's smooth, unpleated black long slit skirt (NO schoolgirl box pleats)
 * with graceful drape flare and bold metallic-gold bottom border.
 */
function createLukaSlitSkirtGeometry() {
  const numLevels = 8;
  const yWaist = 0.372;
  const yHem = 0.156;
  const baseRadii = evalBodyRadii(yWaist, 0.018);

  const pointAt = (theta, y, frac, extraExp = 0) => {
    const flare = 0.005 + Math.pow(frac, 1.15) * 0.036;
    const rx = baseRadii.rx + flare + extraExp;
    const rz = baseRadii.rz + flare * 0.92 + extraExp;
    return new THREE.Vector3(
      rx * signedPow(Math.cos(theta), BODY_SQUIRCLE_E),
      y,
      rz * signedPow(Math.sin(theta), BODY_SQUIRCLE_E)
    );
  };

  const rings = [
    { y: yHem + 0.004, pointFn: (t, y) => pointAt(t, y, 1.0, -0.050), colorFn: () => [0.42, 0.42, 0.46] }
  ];
  for (let i = 0; i <= numLevels; i++) {
    const tUp = i / numLevels;
    const frac = 1 - tUp;
    const y = yHem + tUp * (yWaist - yHem);
    rings.push({
      y,
      pointFn: (theta, yy) => pointAt(theta, yy, frac, 0),
      colorFn: () => {
        const s = 0.72 + 0.28 * (1 - smoothstep(0.62, 1.0, tUp));
        return [s, s, s];
      }
    });
  }
  rings.push({ y: yWaist + 0.004, pointFn: (t, y) => pointAt(t, y, 0.0, -0.028), colorFn: () => [0.68, 0.68, 0.72] });
  return createLoftedPerimeterGeometry(rings, 112, true);
}

/**
 * Builds the bold, wide metallic-gold bottom hem border on Megurine Luka's long slit dress skirt.
 */
function createLukaSkirtGoldHemGeometry() {
  const yWaist = 0.372;
  const yBot = 0.152;
  const yTop = 0.194;
  const baseRadii = evalBodyRadii(yWaist, 0.018);

  const makeRing = (y, frac, extraExp) => ({
    y,
    pointFn: (theta, yy) => {
      const flare = 0.005 + Math.pow(frac, 1.15) * 0.036;
      const rx = baseRadii.rx + flare + extraExp;
      const rz = baseRadii.rz + flare * 0.92 + extraExp;
      return new THREE.Vector3(
        rx * signedPow(Math.cos(theta), BODY_SQUIRCLE_E),
        yy,
        rz * signedPow(Math.sin(theta), BODY_SQUIRCLE_E)
      );
    }
  });

  const rings = [
    makeRing(yBot + 0.002, 1.0, -0.010),
    makeRing(yBot, 1.0, 0.0055),
    makeRing((yBot + yTop) * 0.5, 0.93, 0.0065),
    makeRing(yTop, 0.85, 0.0052),
    makeRing(yTop + 0.002, 0.85, -0.006)
  ];
  return createLoftedPerimeterGeometry(rings, 112, false);
}

/**
 * Megurine Luka (Fortnite Sprite style, faithful to canonical V2/Sekai design):
 * - Long straight pastel sakura-pink flowing hair veil (flaring softly outward at bottom, NO Miku twintails)
 * - Metallic gold braided headband + compact gold-and-blue ear-pieces (NO bulky black headphones)
 * - Sleeveless black mock-neck bodice with royal-blue collar & jewel, iconic metallic-gold infinity/horn
 *   chest scroll & center gold zipper, criss-cross gold waist belt
 * - Smooth unpleated black long slit skirt with wide gold hem & diagonal gold slit trim
 * - Metallic gold forearm cuffs & golden boots!
 */
export function buildLuka() {
  const goldGlossMat = new THREE.MeshPhysicalMaterial({
    color: '#f2c144',
    roughness: 0.24,
    metalness: 0.68,
    clearcoat: 0.38,
    clearcoatRoughness: 0.22,
    envMapIntensity: 1.12
  });

  const goldBootMat = new THREE.MeshPhysicalMaterial({
    color: '#e5b232',
    roughness: 0.32,
    metalness: 0.52,
    clearcoat: 0.28,
    clearcoatRoughness: 0.28,
    envMapIntensity: 0.95
  });

  const { group, hairMat } = createFortniteSpriteBase({
    hairColor: '#ffb5d2',
    includeUniform: false,
    legMaterial: goldBootMat,
    eyeColors: {
      irisTop: '#165a96',
      irisBottom: '#42b8ee',
      irisGlow: '#d9f6ff',
      irisRim: '#0a2d52'
    },
    eyeStyle: 'elegant',
    blushOpacity: 0.16,
    mouthStyle: 'gentle',
    hairStyle: 'luka'
  });

  const dressMat = makeFabricMaterial('#1f232e', 0.84, { vertexColors: true });
  const skirtMat = makeFabricMaterial('#1a1e28', 0.86, { vertexColors: true });
  const royalBlueMat = new THREE.MeshPhysicalMaterial({
    color: '#1b58e0',
    emissive: '#103db8',
    emissiveIntensity: 0.36,
    roughness: 0.16,
    metalness: 0.12,
    clearcoat: 0.92,
    clearcoatRoughness: 0.08,
    envMapIntensity: 1.0
  });
  const gemMat = new THREE.MeshPhysicalMaterial({
    color: '#2088ff',
    emissive: '#1460f5',
    emissiveIntensity: 0.62,
    roughness: 0.08,
    metalness: 0.06,
    clearcoat: 1.0,
    clearcoatRoughness: 0.05,
    envMapIntensity: 1.2
  });

  // 1. Custom Black Mock-Neck Sleeveless Bodice (NO sailor V-collar)
  const bodice = new THREE.Mesh(createLukaBodiceGeometry(), dressMat);
  bodice.castShadow = true;
  bodice.receiveShadow = true;
  group.add(bodice);

  // High royal-blue mock-neck collar ring at the throat
  const neckRings = [
    { y: 0.674, expand: 0.016 },
    { y: 0.676, expand: 0.028 },
    { y: 0.696, expand: 0.029 },
    { y: 0.714, expand: 0.027 },
    { y: 0.716, expand: 0.012 }
  ];
  const mockNeck = new THREE.Mesh(createLoftedPerimeterGeometry(neckRings, 84, false), royalBlueMat);
  mockNeck.castShadow = true;
  group.add(mockNeck);

  // Iconic royal-blue teardrop throat jewel framed in gold
  const jewelAnchor = evalBodySurface(0.670, Math.PI * 0.5, 0.036);
  const jewelBezel = new THREE.Mesh(new THREE.SphereGeometry(0.044, 18, 14), goldGlossMat);
  jewelBezel.scale.set(0.86, 1.22, 0.44);
  jewelBezel.position.copy(jewelAnchor);
  group.add(jewelBezel);

  const jewelCore = new THREE.Mesh(new THREE.SphereGeometry(0.032, 18, 14), gemMat);
  jewelCore.scale.set(0.80, 1.18, 0.48);
  jewelCore.position.set(jewelAnchor.x, jewelAnchor.y, jewelAnchor.z + 0.010);
  group.add(jewelCore);

  // 2. Iconic Metallic Gold Chest Infinity/Horn Scroll Ornament (straight from canonical Luka!)
  const scrollPts = [];
  const scrollSegs = 48;
  for (let i = 0; i <= scrollSegs; i++) {
    const t = (i / scrollSegs) * Math.PI * 2;
    // Smooth horizontal figure-8 / infinity brass loop across the upper chest
    const sx = Math.sin(t) * 0.245;
    const sy = 0.588 + Math.sin(t * 2) * 0.048;
    const theta = Math.PI * 0.5 - sx / 0.40;
    scrollPts.push(evalBodySurface(sy, theta, 0.032));
  }
  const scrollMesh = new THREE.Mesh(
    new THREE.TubeGeometry(new THREE.CatmullRomCurve3(scrollPts, true), 56, 0.0145, 10, true),
    goldGlossMat
  );
  scrollMesh.castShadow = true;
  group.add(scrollMesh);

  // Outer sweeping gold oval frame encircling the infinity motif (signature Luka horn-scroll collar)
  const framePts = [];
  for (let i = 0; i <= 36; i++) {
    const t = (i / 36) * Math.PI * 2;
    const fx = Math.cos(t) * 0.265;
    const fy = 0.588 + Math.sin(t) * 0.058;
    const theta = Math.PI * 0.5 - fx / 0.40;
    framePts.push(evalBodySurface(fy, theta, 0.029));
  }
  const frameMesh = new THREE.Mesh(
    new THREE.TubeGeometry(new THREE.CatmullRomCurve3(framePts, true), 48, 0.0095, 8, true),
    goldGlossMat
  );
  group.add(frameMesh);

  // Central vertical metallic gold zipper line running straight down front bodice
  const zipPts = [
    evalBodySurface(0.648, Math.PI * 0.5, 0.028),
    evalBodySurface(0.515, Math.PI * 0.5, 0.029),
    evalBodySurface(0.376, Math.PI * 0.5, 0.029)
  ];
  const zipper = new THREE.Mesh(
    new THREE.TubeGeometry(new THREE.CatmullRomCurve3(zipPts), 14, 0.0115, 8, false),
    goldGlossMat
  );
  group.add(zipper);

  // 3. Iconic Criss-Cross Angled Metallic Gold Waist Belt
  for (const dir of [-1, 1]) {
    const beltPts = [];
    const segs = 48;
    for (let i = 0; i <= segs; i++) {
      const theta = (i / segs) * Math.PI * 2;
      const sideWave = Math.cos(theta) * dir;
      const yBelt = 0.378 + sideWave * 0.032;
      beltPts.push(evalBodySurface(yBelt, theta, 0.027));
    }
    const beltMesh = new THREE.Mesh(
      new THREE.TubeGeometry(new THREE.CatmullRomCurve3(beltPts, true), 64, 0.0125, 8, true),
      goldGlossMat
    );
    beltMesh.castShadow = true;
    group.add(beltMesh);
  }
  const beltBuckle = new THREE.Mesh(
    new RoundedBoxGeometry(0.064, 0.044, 0.026, 3, 0.008),
    goldGlossMat
  );
  const bucklePos = evalBodySurface(0.376, Math.PI * 0.5, 0.035);
  beltBuckle.position.copy(bucklePos);
  group.add(beltBuckle);

  // 4. Smooth Unpleated Black Long Slit Skirt + Wide Gold Hem + Diagonal Gold Wrap-Slit Trim
  const lukaSkirt = new THREE.Mesh(createLukaSlitSkirtGeometry(), skirtMat);
  lukaSkirt.castShadow = true;
  lukaSkirt.receiveShadow = true;
  group.add(lukaSkirt);

  const lukaHem = new THREE.Mesh(createLukaSkirtGoldHemGeometry(), goldGlossMat);
  lukaHem.castShadow = true;
  lukaHem.receiveShadow = true;
  group.add(lukaHem);

  // Diagonal gold slit trim sweeping across the front-right side of the black skirt
  const slitPts = [
    evalBodySurface(0.352, Math.PI * 0.5 - 0.44, 0.030),
    evalBodySurface(0.268, Math.PI * 0.5 - 0.32, 0.042),
    evalBodySurface(0.174, Math.PI * 0.5 - 0.14, 0.056)
  ];
  const slitTrim = new THREE.Mesh(
    new THREE.TubeGeometry(new THREE.CatmullRomCurve3(slitPts), 18, 0.013, 8, false),
    goldGlossMat
  );
  group.add(slitTrim);

  // 5. Sleek Metallic Gold Forearm Gloves / Cuffs on Luka's stubby arms
  for (const side of [-1, 1]) {
    const cuff = new THREE.Mesh(
      new THREE.CylinderGeometry(0.068, 0.056, 0.078, 18),
      goldGlossMat
    );
    cuff.position.set(side * 0.448, 0.486, 0.072);
    cuff.rotation.z = side * 1.04;
    cuff.rotation.y = side * -0.18;
    cuff.castShadow = true;
    tagAnimPart(cuff, side < 0 ? 'armL' : 'armR', new THREE.Vector3(side * 0.36, 0.54, 0.055));
    group.add(cuff);
  }

  // 6. Lush, Voluminous Sculpted Long Sakura-Pink Flowing Hair (tangential crown drape -> graceful A-line flare & feathered tips)
  const lukaShadeOpts = { tipShadeAmt: 0.15, lowShadeAmt: 0.08, warmShadow: true };
  // Gradual root ramp originating inside the crown apex so locks flow tangentially over hairCap with zero back shelf
  const lukaRoot = (t) => 0.12 + 0.88 * smoothstep(0.0, 0.26, t);
  const lukaTip = (t, taperStart = 0.64) =>
    Math.pow(Math.max(0.001, 1 - smoothstep(taperStart, 1.0, t)), 0.72) *
    Math.sin(Math.min(1, (1 - t) / 0.09) * Math.PI * 0.5);

  // Inner curved backing sheet tucked neatly behind the torso so zero gaps peek between outer locks
  const backDrapeRef = new THREE.Vector3(0, 0.70, 0.04);
  const innerDrapePts = [
    new THREE.Vector3(0.0, 1.24, -0.08),
    new THREE.Vector3(0.0, 1.08, -0.29),
    new THREE.Vector3(0.0, 0.82, -0.345),
    new THREE.Vector3(0.0, 0.50, -0.370),
    new THREE.Vector3(0.0, 0.22, -0.395)
  ];
  const innerDrapeGeo = createSculptedHairRibbon(
    innerDrapePts,
    (t) => (0.28 + 0.12 * Math.sin(t * Math.PI * 0.82)) * lukaRoot(t) * (0.35 + 0.65 * (1 - smoothstep(0.75, 1.0, t))),
    (t) => 0.050 * lukaRoot(t) * (1 - t * 0.45),
    {
      tubularSegments: 24,
      radialSegments: 12,
      referenceCenter: backDrapeRef,
      ridgeFactor: 0.12,
      shadeOptions: { tipShadeAmt: 0.24, lowShadeAmt: 0.14, warmShadow: true }
    }
  );
  const innerDrapeMesh = new THREE.Mesh(innerDrapeGeo, hairMat);
  innerDrapeMesh.castShadow = true;
  innerDrapeMesh.receiveShadow = true;
  group.add(innerDrapeMesh);

  const veilStrands = [
    // Center-back lush primary lock flowing tangentially over the crown dome & flaring gently near the hem
    {
      pts: [
        new THREE.Vector3(0.0, 1.278, -0.03),
        new THREE.Vector3(0.0, 1.195, -0.245),
        new THREE.Vector3(0.0, 0.960, -0.365),
        new THREE.Vector3(0.0, 0.620, -0.402),
        new THREE.Vector3(0.0, 0.320, -0.440),
        new THREE.Vector3(0.0, 0.140, -0.462)
      ],
      w: (t) => (0.174 + 0.044 * smoothstep(0.22, 0.74, t)) * lukaRoot(t) * lukaTip(t, 0.68),
      th: (t) => (0.068 + 0.016 * Math.sin(t * Math.PI * 0.72)) * lukaRoot(t) * lukaTip(t, 0.66),
      ref: new THREE.Vector3(0, 0.74, 0.04),
      ridge: 0.26
    }
  ];

  // Symmetric multi-layered A-line cascading locks flowing seamlessly from crown dome around to the back
  for (const side of [-1, 1]) {
    // A. Sleek upper-side to gently outward-flaring shoulder cascade (smooth temple -> graceful A-line flare)
    veilStrands.push({
      animSide: side,
      pts: [
        new THREE.Vector3(side * 0.14, 1.268, -0.03),
        new THREE.Vector3(side * 0.325, 1.165, -0.095),
        new THREE.Vector3(side * 0.388, 0.920, -0.132),
        new THREE.Vector3(side * 0.446, 0.580, -0.148),
        new THREE.Vector3(side * 0.502, 0.300, -0.135),
        new THREE.Vector3(side * 0.548, 0.142, -0.098)
      ],
      w: (t) => (0.130 + 0.034 * smoothstep(0.24, 0.72, t)) * lukaRoot(t) * lukaTip(t, 0.64),
      th: (t) => (0.064 + 0.014 * Math.sin(t * Math.PI * 0.76)) * lukaRoot(t) * lukaTip(t, 0.62),
      ref: new THREE.Vector3(0, 0.68, -0.10),
      ridge: 0.28
    });

    // B. Softly layered outer-back flowing wing lock framing the lower skirt with silky outward curve
    veilStrands.push({
      animSide: side,
      pts: [
        new THREE.Vector3(side * 0.15, 1.268, -0.06),
        new THREE.Vector3(side * 0.335, 1.160, -0.165),
        new THREE.Vector3(side * 0.402, 0.895, -0.218),
        new THREE.Vector3(side * 0.468, 0.540, -0.245),
        new THREE.Vector3(side * 0.522, 0.270, -0.238),
        new THREE.Vector3(side * 0.562, 0.128, -0.205)
      ],
      w: (t) => (0.142 + 0.036 * smoothstep(0.24, 0.74, t)) * lukaRoot(t) * lukaTip(t, 0.64),
      th: (t) => (0.068 + 0.014 * Math.sin(t * Math.PI * 0.74)) * lukaRoot(t) * lukaTip(t, 0.62),
      ref: new THREE.Vector3(0, 0.68, -0.04),
      ridge: 0.28
    });

    // C. Side-back corner cascading lock bridging the outer silhouette smoothly into the back curtain
    veilStrands.push({
      pts: [
        new THREE.Vector3(side * 0.12, 1.272, -0.07),
        new THREE.Vector3(side * 0.280, 1.175, -0.220),
        new THREE.Vector3(side * 0.358, 0.915, -0.295),
        new THREE.Vector3(side * 0.408, 0.575, -0.338),
        new THREE.Vector3(side * 0.440, 0.290, -0.360),
        new THREE.Vector3(side * 0.454, 0.138, -0.362)
      ],
      w: (t) => (0.158 + 0.038 * smoothstep(0.22, 0.74, t)) * lukaRoot(t) * lukaTip(t, 0.66),
      th: (t) => (0.068 + 0.014 * Math.sin(t * Math.PI * 0.74)) * lukaRoot(t) * lukaTip(t, 0.64),
      ref: new THREE.Vector3(0, 0.70, 0.03),
      ridge: 0.26
    });

    // D. Inner-back sculpted flute lock flanking the center-back plume
    veilStrands.push({
      pts: [
        new THREE.Vector3(side * 0.06, 1.276, -0.05),
        new THREE.Vector3(side * 0.165, 1.190, -0.240),
        new THREE.Vector3(side * 0.215, 0.945, -0.345),
        new THREE.Vector3(side * 0.240, 0.610, -0.388),
        new THREE.Vector3(side * 0.254, 0.315, -0.422),
        new THREE.Vector3(side * 0.258, 0.146, -0.438)
      ],
      w: (t) => (0.162 + 0.038 * smoothstep(0.22, 0.74, t)) * lukaRoot(t) * lukaTip(t, 0.66),
      th: (t) => (0.068 + 0.014 * Math.sin(t * Math.PI * 0.74)) * lukaRoot(t) * lukaTip(t, 0.64),
      ref: new THREE.Vector3(0, 0.72, 0.04),
      ridge: 0.26
    });
  }

  for (const s of veilStrands) {
    const geo = createSculptedHairRibbon(s.pts, s.w, s.th, {
      tubularSegments: 28,
      radialSegments: 12,
      referenceCenter: s.ref,
      ridgeFactor: s.ridge,
      shadeOptions: lukaShadeOpts
    });
    const mesh = new THREE.Mesh(geo, hairMat);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    if (s.animSide) {
      tagAnimPart(
        mesh,
        s.animSide < 0 ? 'hairL' : 'hairR',
        new THREE.Vector3(s.animSide * 0.22, 1.22, -0.12)
      );
    }
    group.add(mesh);
  }

  // 7. Signature Sleek Metallic Gold Headset Band + Compact Gold & Sapphire Ear-Pieces
  const hbPts = [];
  const hbSegs = 28;
  for (let i = 0; i <= hbSegs; i++) {
    const a = (i / hbSegs) * Math.PI;
    hbPts.push(
      new THREE.Vector3(
        Math.cos(a) * 0.448,
        0.875 + Math.sin(a) * 0.442,
        0.046 - Math.sin(a) * 0.052
      )
    );
  }
  const hbCurve = new THREE.CatmullRomCurve3(hbPts);
  const goldHeadband = new THREE.Mesh(
    new THREE.TubeGeometry(hbCurve, 36, 0.019, 10, false),
    goldGlossMat
  );
  goldHeadband.castShadow = true;
  group.add(goldHeadband);

  // Subtle flush braided gold accents nestled neatly along the smooth headband
  const beadGeo = new THREE.SphereGeometry(0.021, 10, 8);
  for (let i = 4; i <= 14; i++) {
    const t = i / 18;
    const pt = hbCurve.getPointAt(t);
    const bead = new THREE.Mesh(beadGeo, goldGlossMat);
    bead.position.copy(pt);
    bead.scale.set(1.15, 0.85, 1.05);
    group.add(bead);
  }

  // Sleek compact metallic-gold ear-pieces with glowing royal-blue sapphire center (clearly visible outside side locks!)
  for (const side of [-1, 1]) {
    const earDisc = new THREE.Mesh(
      new THREE.CylinderGeometry(0.092, 0.092, 0.056, 22),
      goldGlossMat
    );
    earDisc.position.set(side * 0.448, 0.875, 0.048);
    earDisc.rotation.z = Math.PI * 0.5 + side * -0.08;
    earDisc.castShadow = true;
    group.add(earDisc);

    const blueGem = new THREE.Mesh(
      new THREE.CylinderGeometry(0.050, 0.050, 0.064, 18),
      gemMat
    );
    blueGem.position.set(side * 0.453, 0.875, 0.048);
    blueGem.rotation.z = Math.PI * 0.5 + side * -0.08;
    group.add(blueGem);
  }

  return group;
}

/**
 * Converts a character THREE.Group template and an array of transforms into a small set
 * of InstancedMeshes (one per child mesh) so hundreds of chibis render in milliseconds.
 * Exposes `container.userData.updateTransforms(nextTransforms)` for zero-allocation animation updates.
 */
export function createInstancedCharacterBatch(templateGroup, transforms) {
  const container = new THREE.Group();
  if (!transforms || transforms.length === 0) return container;

  templateGroup.updateMatrixWorld(true);
  const childMeshes = [];
  templateGroup.traverse((obj) => {
    if (obj.isMesh) {
      childMeshes.push(obj);
    }
  });

  const dummy = new THREE.Object3D();
  dummy.rotation.order = 'ZYX';
  const partDummy = new THREE.Object3D();
  partDummy.rotation.order = 'ZYX';
  const partMatrix = new THREE.Matrix4();
  const instanceMatrix = new THREE.Matrix4();
  const charMatrices = Array.from({ length: transforms.length }, () => new THREE.Matrix4());
  const instancedMeshes = [];

  for (const child of childMeshes) {
    const inst = new THREE.InstancedMesh(child.geometry, child.material, transforms.length);
    inst.castShadow = child.castShadow;
    inst.receiveShadow = child.receiveShadow;
    const childMatrixWorld = child.matrixWorld.clone();
    const animPart = child.userData.animPart || null;
    const animPivot = child.userData.animPivot ? child.userData.animPivot.clone() : null;
    const childFromPivot = animPivot
      ? new THREE.Matrix4()
          .makeTranslation(-animPivot.x, -animPivot.y, -animPivot.z)
          .multiply(childMatrixWorld)
      : null;
    instancedMeshes.push({
      inst,
      childMatrixWorld,
      animPart,
      animPivot,
      childFromPivot
    });
    container.add(inst);
  }

  function applyTransforms(list) {
    const count = Math.min(list.length, transforms.length);
    for (let i = 0; i < count; i++) {
      const t = list[i];
      const baseScale = t.scale ?? 1;
      dummy.position.set(t.position.x, t.position.y, t.position.z);
      dummy.rotation.set(t.rotationX ?? 0, t.rotationY ?? 0, t.rotationZ ?? 0, 'ZYX');
      dummy.scale.set(
        t.scaleX ?? baseScale,
        t.scaleY ?? baseScale,
        t.scaleZ ?? baseScale
      );
      dummy.updateMatrix();
      charMatrices[i].copy(dummy.matrix);
    }

    for (const entry of instancedMeshes) {
      const { inst, childMatrixWorld, animPart, animPivot, childFromPivot } = entry;
      for (let i = 0; i < count; i++) {
        const partOffset = animPart ? list[i].parts?.[animPart] : null;
        if (partOffset) {
          if (animPivot) {
            partDummy.position.set(
              animPivot.x + (partOffset.tx ?? 0),
              animPivot.y + (partOffset.ty ?? 0),
              animPivot.z + (partOffset.tz ?? 0)
            );
            partDummy.rotation.set(
              partOffset.rx ?? 0,
              partOffset.ry ?? 0,
              partOffset.rz ?? 0,
              'ZYX'
            );
            partDummy.scale.set(
              partOffset.sx ?? 1,
              partOffset.sy ?? 1,
              partOffset.sz ?? 1
            );
            partDummy.updateMatrix();
            partMatrix.multiplyMatrices(partDummy.matrix, childFromPivot);
          } else {
            partDummy.position.set(
              partOffset.tx ?? 0,
              partOffset.ty ?? 0,
              partOffset.tz ?? 0
            );
            partDummy.rotation.set(
              partOffset.rx ?? 0,
              partOffset.ry ?? 0,
              partOffset.rz ?? 0,
              'ZYX'
            );
            partDummy.scale.set(
              partOffset.sx ?? 1,
              partOffset.sy ?? 1,
              partOffset.sz ?? 1
            );
            partDummy.updateMatrix();
            partMatrix.multiplyMatrices(childMatrixWorld, partDummy.matrix);
          }
          instanceMatrix.multiplyMatrices(charMatrices[i], partMatrix);
        } else {
          instanceMatrix.multiplyMatrices(charMatrices[i], childMatrixWorld);
        }
        inst.setMatrixAt(i, instanceMatrix);
      }
      inst.instanceMatrix.needsUpdate = true;
    }
  }

  applyTransforms(transforms);
  container.userData.updateTransforms = applyTransforms;

  return container;
}
