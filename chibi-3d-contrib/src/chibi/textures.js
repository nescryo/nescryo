import * as THREE from 'three';

/**
 * Helper to draw a crisp 4-point anime sparkle star inside the iris.
 */
function drawSparkleStar(ctx, x, y, rOuter, rInner, color) {
  ctx.save();
  ctx.fillStyle = color;
  ctx.beginPath();
  for (let i = 0; i < 8; i++) {
    const a = (i * Math.PI) / 4;
    const r = i % 2 === 0 ? rOuter : rInner;
    const px = x + Math.cos(a) * r;
    const py = y + Math.sin(a) * r;
    if (i === 0) ctx.moveTo(px, py);
    else ctx.lineTo(px, py);
  }
  ctx.closePath();
  ctx.fill();
  ctx.restore();
}

/**
 * Generates a luminous, jewel-like chibi eye texture matching the Fortnite Sprite aesthetic:
 * soft inset socket feathering, deep pitch-black upper-center pupil, vibrant lower iris crescent,
 * crisp glass catchlights, and character-specific eyelid / lash / sparkle styling.
 *
 * `side`: -1 for viewer-left eye, +1 for viewer-right eye (mirrors outer lashes & angled lids cleanly).
 */
export function createEyeTexture({
  irisTop,
  irisBottom,
  irisGlow,
  irisRim = '#083a40',
  eyeStyle = 'classic',
  side = 1
}) {
  const size = 512;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');

  ctx.clearRect(0, 0, size, size);
  const cx = size / 2;
  const cy = size / 2;
  const rx = size * 0.405;
  const ry = size * 0.42;

  // Eyelid crop & slant parameters (0 = full open oval, higher = calmer / half-lidded)
  // `outerDir` points toward the outer temple (+1 on viewer-right eye, -1 on viewer-left eye)
  const outerDir = side >= 0 ? 1 : -1;
  let lidDrop = 0.0; // fraction of eye height cropped from top edge
  let lidTilt = 0.0; // positive = lower toward inner nose, higher toward outer temple
  let lidArch = 0.0; // upward arch curve of the lid line
  if (eyeStyle === 'elegant') {
    lidDrop = 0.155;
    lidTilt = -0.020; // soft serene calm grace toward outer winged lash
    lidArch = 0.115;
  } else if (eyeStyle === 'tsundere') {
    lidDrop = 0.30;
    lidTilt = 0.048; // classic unimpressed slight inner slant
    lidArch = 0.018;
  } else if (eyeStyle === 'cool') {
    lidDrop = 0.165;
    lidTilt = 0.068; // confident lively boyish slant
    lidArch = 0.036;
  }

  const lidBaseY = cy - ry + lidDrop * (ry * 2);
  const lidYInner = lidBaseY + lidTilt * ry;
  const lidYOuter = lidBaseY - lidTilt * ry;
  const lidXInner = cx - outerDir * rx * 1.15;
  const lidXOuter = cx + outerDir * rx * 1.15;
  const lidCtrlY = lidBaseY - lidArch * ry;

  // Clip path for open eye region (full oval, or oval intersected with upper eyelid line)
  const applyLidClip = () => {
    if (lidDrop <= 0.001) return;
    ctx.beginPath();
    ctx.moveTo(lidXInner, lidYInner);
    ctx.quadraticCurveTo(cx, lidCtrlY, lidXOuter, lidYOuter);
    ctx.lineTo(lidXOuter, size);
    ctx.lineTo(lidXInner, size);
    ctx.closePath();
    ctx.clip();
  };

  // 1. Soft inset socket shading around eye perimeter so eyes seat organically into the plush face
  ctx.save();
  applyLidClip();
  const shadowGrad = ctx.createRadialGradient(cx, cy - ry * 0.05, rx * 0.86, cx, cy, rx * 1.20);
  shadowGrad.addColorStop(0.0, 'rgba(38, 22, 34, 0.56)');
  shadowGrad.addColorStop(0.45, 'rgba(54, 34, 48, 0.24)');
  shadowGrad.addColorStop(1.0, 'rgba(54, 34, 48, 0.0)');
  ctx.fillStyle = shadowGrad;
  ctx.beginPath();
  ctx.ellipse(cx, cy, rx * 1.20, ry * 1.18, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();

  // Clip all interior eye layers to the smooth oval eyeball (+ eyelid if half-lidded)
  ctx.save();
  applyLidClip();
  ctx.beginPath();
  ctx.ellipse(cx, cy, rx, ry, 0, 0, Math.PI * 2);
  ctx.clip();

  // 2. Deep glossy obsidian glass base transitioning cleanly into rich lower iris
  const baseGrad = ctx.createLinearGradient(cx, cy - ry, cx, cy + ry);
  baseGrad.addColorStop(0.0, '#020306');
  baseGrad.addColorStop(0.42, '#04080e');
  baseGrad.addColorStop(0.66, irisTop);
  baseGrad.addColorStop(0.88, irisBottom);
  baseGrad.addColorStop(1.0, irisRim);
  ctx.fillStyle = baseGrad;
  ctx.fillRect(0, 0, size, size);

  // 3. Saturated colored iris wrap along lower & side rim (prominent Fortnite Sprite jewel ring)
  const rimGrad = ctx.createRadialGradient(cx, cy - ry * 0.08, rx * 0.50, cx, cy + ry * 0.05, rx * 1.02);
  rimGrad.addColorStop(0.0, 'rgba(0, 0, 0, 0)');
  rimGrad.addColorStop(0.58, `${irisTop}85`);
  rimGrad.addColorStop(0.84, `${irisBottom}f5`);
  rimGrad.addColorStop(1.0, `${irisRim}ff`);
  ctx.fillStyle = rimGrad;
  ctx.fillRect(0, 0, size, size);

  // 4. Broad luminous lower iris crescent (vivid jewel glow)
  const glowGrad = ctx.createRadialGradient(
    cx,
    cy + ry * 0.65,
    rx * 0.04,
    cx,
    cy + ry * 0.38,
    rx * 0.86
  );
  glowGrad.addColorStop(0.0, irisGlow);
  glowGrad.addColorStop(0.40, irisBottom);
  glowGrad.addColorStop(0.76, `${irisTop}aa`);
  glowGrad.addColorStop(1.0, 'rgba(0, 0, 0, 0)');
  ctx.fillStyle = glowGrad;
  ctx.beginPath();
  ctx.ellipse(cx, cy + ry * 0.36, rx * 0.92, ry * 0.66, 0, 0, Math.PI * 2);
  ctx.fill();

  // 5. Crisp luminous inner crescent along lower iris (inset neatly inside rich dark iris rim)
  ctx.save();
  const arcGrad = ctx.createLinearGradient(cx, cy + ry * 0.24, cx, cy + ry * 0.90);
  arcGrad.addColorStop(0.0, 'rgba(255, 255, 255, 0)');
  arcGrad.addColorStop(0.45, `${irisGlow}cc`);
  arcGrad.addColorStop(0.80, '#fffffff0');
  arcGrad.addColorStop(1.0, `${irisBottom}44`);
  ctx.strokeStyle = arcGrad;
  ctx.lineWidth = eyeStyle === 'cheerful' ? size * 0.072 : size * 0.062;
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.arc(cx, cy + ry * 0.06, rx * 0.67, 0.18 * Math.PI, 0.82 * Math.PI);
  ctx.stroke();
  ctx.restore();

  // 6. Deep pitch-black upper-center pupil (strong contrast against glowing lower crescent)
  const pupilShiftY = lidDrop > 0.22 ? ry * 0.04 : 0;
  const pupilScale = eyeStyle === 'tsundere' ? 0.57 : eyeStyle === 'cool' ? 0.60 : 0.64;
  const pupilGrad = ctx.createRadialGradient(
    cx,
    cy - ry * 0.14 + pupilShiftY,
    rx * 0.12,
    cx,
    cy - ry * 0.12 + pupilShiftY,
    rx * (pupilScale + 0.02)
  );
  pupilGrad.addColorStop(0.0, '#010204');
  pupilGrad.addColorStop(0.80, '#020408');
  pupilGrad.addColorStop(0.93, '#050d14');
  pupilGrad.addColorStop(1.0, 'rgba(5, 13, 20, 0)');
  ctx.fillStyle = pupilGrad;
  ctx.beginPath();
  ctx.ellipse(cx, cy - ry * 0.13 + pupilShiftY, rx * pupilScale, ry * (pupilScale - 0.03), 0, 0, Math.PI * 2);
  ctx.fill();

  // 7. Soft upper eyelid cast shadow (tracks lower for half-lidded characters)
  const lidShadowTop = lidDrop > 0 ? lidBaseY - ry * 0.06 : cy - ry;
  const lidShadowBot = lidDrop > 0 ? lidBaseY + ry * 0.42 : cy - ry * 0.38;
  const lidGrad = ctx.createLinearGradient(cx, lidShadowTop, cx, lidShadowBot);
  lidGrad.addColorStop(0.0, 'rgba(2, 3, 6, 0.90)');
  lidGrad.addColorStop(0.55, 'rgba(2, 3, 6, 0.32)');
  lidGrad.addColorStop(1.0, 'rgba(2, 3, 6, 0.0)');
  ctx.fillStyle = lidGrad;
  ctx.fillRect(0, 0, size, lidShadowBot);

  // 8. Primary pure-white catchlight (adjusted cleanly per eye style)
  ctx.save();
  ctx.shadowColor = 'rgba(255, 255, 255, 0.55)';
  ctx.shadowBlur = 7;
  ctx.fillStyle = '#ffffff';
  const glintY = lidDrop > 0.24 ? cy - ry * 0.10 : lidDrop > 0.15 ? cy - ry * 0.16 : cy - ry * 0.25;
  const glintRx = eyeStyle === 'cheerful' ? rx * 0.255 : eyeStyle === 'tsundere' ? rx * 0.185 : rx * 0.235;
  const glintRy = eyeStyle === 'cheerful' ? ry * 0.245 : eyeStyle === 'tsundere' ? ry * 0.175 : ry * 0.225;
  ctx.beginPath();
  ctx.ellipse(cx + rx * 0.19, glintY, glintRx, glintRy, -0.20, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();

  // 9. Character-specific secondary glints / playful sparkles
  if (eyeStyle === 'cheerful') {
    // Extra bubbly Rin double-sparkle glints
    ctx.fillStyle = 'rgba(255, 255, 255, 0.88)';
    ctx.beginPath();
    ctx.arc(cx - rx * 0.27, cy + ry * 0.34, rx * 0.088, 0, Math.PI * 2);
    ctx.fill();
    drawSparkleStar(ctx, cx + rx * 0.24, cy + ry * 0.36, rx * 0.11, rx * 0.036, 'rgba(255, 255, 255, 0.92)');
  } else if (eyeStyle === 'playful') {
    // Cheeky Teto 4-point sparkle glint
    drawSparkleStar(ctx, cx - rx * 0.26, cy + ry * 0.32, rx * 0.135, rx * 0.044, 'rgba(255, 255, 255, 0.94)');
    ctx.fillStyle = 'rgba(255, 255, 255, 0.72)';
    ctx.beginPath();
    ctx.arc(cx + rx * 0.26, cy + ry * 0.36, rx * 0.055, 0, Math.PI * 2);
    ctx.fill();
  } else if (eyeStyle === 'elegant') {
    // Soft luminous pearl lower glint for Luka
    ctx.fillStyle = 'rgba(255, 255, 255, 0.70)';
    ctx.beginPath();
    ctx.ellipse(cx - rx * 0.25, cy + ry * 0.36, rx * 0.072, ry * 0.052, 0.25, 0, Math.PI * 2);
    ctx.fill();
  } else {
    // Delicate small secondary glint on lower-left iris
    ctx.fillStyle = 'rgba(255, 255, 255, 0.55)';
    ctx.beginPath();
    ctx.arc(cx - rx * 0.27, cy + ry * 0.36, rx * 0.056, 0, Math.PI * 2);
    ctx.fill();
  }

  // 10. Deep dark-tinted rim contour framing the glass marble eyeball cleanly
  ctx.strokeStyle = irisRim;
  ctx.lineWidth = size * 0.044;
  ctx.beginPath();
  ctx.ellipse(cx, cy, rx * 0.985, ry * 0.985, 0, 0, Math.PI * 2);
  ctx.stroke();

  ctx.strokeStyle = 'rgba(6, 10, 18, 0.85)';
  ctx.lineWidth = size * 0.022;
  ctx.beginPath();
  ctx.ellipse(cx, cy, rx * 0.99, ry * 0.99, 0, 0, Math.PI * 2);
  ctx.stroke();

  ctx.restore();

  // 11. Crisp upper eyelid / lash strokes drawn cleanly outside the clip so silhouettes stay sharp!
  if (lidDrop > 0.001) {
    // Compute exact horizontal intersection of lid height with the eyeball ellipse
    const dyNorm = clamp((lidBaseY - cy) / ry, -0.96, 0.96);
    const halfSpanX = rx * Math.sqrt(Math.max(0.08, 1 - dyNorm * dyNorm));
    const xIn = cx - outerDir * halfSpanX * 1.02;
    const xOut = cx + outerDir * halfSpanX * 1.04;
    const yIn = lidBaseY + lidTilt * ry * (halfSpanX / rx);
    const yOut = lidBaseY - lidTilt * ry * (halfSpanX / rx);

    ctx.save();
    ctx.strokeStyle = '#0e0b14';
    ctx.lineCap = 'round';
    ctx.lineWidth = eyeStyle === 'tsundere' ? size * 0.052 : eyeStyle === 'cool' ? size * 0.046 : size * 0.042;
    ctx.beginPath();
    ctx.moveTo(xIn, yIn + size * 0.004);
    ctx.quadraticCurveTo(cx, lidCtrlY + size * 0.004, xOut, yOut + size * 0.004);
    ctx.stroke();

    // Luka's delicate graceful winged outer eyelash
    if (eyeStyle === 'elegant') {
      ctx.fillStyle = '#110d18';
      ctx.beginPath();
      ctx.moveTo(xOut - outerDir * size * 0.03, yOut - size * 0.008);
      ctx.quadraticCurveTo(
        xOut + outerDir * size * 0.055,
        yOut - size * 0.015,
        xOut + outerDir * size * 0.095,
        yOut - size * 0.058
      );
      ctx.quadraticCurveTo(
        xOut + outerDir * size * 0.048,
        yOut + size * 0.016,
        xOut - outerDir * size * 0.012,
        yOut + size * 0.024
      );
      ctx.closePath();
      ctx.fill();
    }
    ctx.restore();
  } else if (eyeStyle === 'cheerful' || eyeStyle === 'playful') {
    // Subtle cheerful outer corner lash accent for Rin & Teto
    ctx.save();
    const angOut = outerDir > 0 ? -0.34 : Math.PI + 0.34;
    const lx = cx + Math.cos(angOut) * rx * 0.96;
    const ly = cy + Math.sin(angOut) * ry * 0.96;
    ctx.fillStyle = '#120e18';
    ctx.beginPath();
    ctx.moveTo(lx - outerDir * size * 0.012, ly - size * 0.012);
    ctx.quadraticCurveTo(
      lx + outerDir * size * 0.045,
      ly - size * 0.025,
      lx + outerDir * size * 0.072,
      ly - size * 0.052
    );
    ctx.quadraticCurveTo(
      lx + outerDir * size * 0.032,
      ly + size * 0.008,
      lx - outerDir * size * 0.005,
      ly + size * 0.014
    );
    ctx.closePath();
    ctx.fill();
    ctx.restore();
  }

  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 4;
  return texture;
}

function clamp(v, lo, hi) {
  return Math.max(lo, Math.min(hi, v));
}

/**
 * Generates an ultra-soft velvety cheek blush texture.
 */
export function createBlushTexture(color = '#ff85a8') {
  const size = 128;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');

  const grad = ctx.createRadialGradient(size / 2, size / 2, 2, size / 2, size / 2, size * 0.46);
  grad.addColorStop(0.0, `${color}99`);
  grad.addColorStop(0.45, `${color}3a`);
  grad.addColorStop(1.0, `${color}00`);

  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, size, size);

  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}
