import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';
import { createServer } from 'vite';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const projectRoot = path.resolve(__dirname, '..');
const outputDir = path.join(projectRoot, 'output');

/**
 * Finds an available Chromium binary (env override, cached ms-playwright, or system Chrome).
 */
function findChromiumExecutable() {
  if (process.env.CHROMIUM_PATH && fs.existsSync(process.env.CHROMIUM_PATH)) {
    return process.env.CHROMIUM_PATH;
  }

  try {
    const pwPath = chromium.executablePath();
    if (pwPath && fs.existsSync(pwPath)) {
      return pwPath;
    }
  } catch {
    // Fall through to cache/system lookup
  }

  const cacheRoot = path.join(os.homedir(), '.cache', 'ms-playwright');
  if (fs.existsSync(cacheRoot)) {
    const entries = fs.readdirSync(cacheRoot).sort().reverse();
    for (const entry of entries) {
      if (entry.startsWith('chromium-')) {
        const candidate = path.join(cacheRoot, entry, 'chrome-linux64', 'chrome');
        if (fs.existsSync(candidate)) return candidate;
        const legacy = path.join(cacheRoot, entry, 'chrome-linux', 'chrome');
        if (fs.existsSync(legacy)) return legacy;
      }
    }
  }

  const systemCandidates = [
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser',
    '/usr/bin/google-chrome',
    '/usr/bin/google-chrome-stable'
  ];
  for (const c of systemCandidates) {
    if (fs.existsSync(c)) return c;
  }

  return undefined;
}

async function renderScene(browser, baseUrl, { query, width, height, outFile, omitBackground }) {
  const page = await browser.newPage({
    viewport: { width, height },
    deviceScaleFactor: 1
  });

  const errors = [];
  page.on('pageerror', (err) => errors.push(err.message));
  page.on('console', (msg) => {
    if (msg.type() === 'error') errors.push(msg.text());
  });

  await page.goto(`${baseUrl}/?${query}`, { waitUntil: 'networkidle' });
  await page.waitForFunction(() => window.__RENDER_READY__ === true, { timeout: 30000 });
  // Give WebGL one extra animation frame to settle
  await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));

  fs.mkdirSync(path.dirname(outFile), { recursive: true });
  await page.screenshot({ path: outFile, omitBackground });
  await page.close();

  if (errors.length > 0) {
    console.warn(`Console/page errors while rendering ${path.basename(outFile)}:`, errors);
  }
  console.log(`Rendered -> ${outFile}`);
}

function encodeWebPFromFrames({
  framesDir,
  outFile,
  fps,
  quality,
  firstFrameQuality,
  alphaQuality,
  method,
  overlayPath = null
}) {
  fs.mkdirSync(path.dirname(outFile), { recursive: true });
  const frameDurationMs = Math.round(1000 / fps);
  const encoderScript = path.join(__dirname, 'encode-webp.py');
  const encoderArgs = [
    encoderScript,
    '--input-dir',
    framesDir,
    '--output',
    outFile,
    '--duration',
    String(frameDurationMs),
    '--quality',
    String(quality),
    '--alpha-quality',
    String(alphaQuality),
    '--method',
    String(method)
  ];
  if (firstFrameQuality !== null && firstFrameQuality !== undefined) {
    encoderArgs.push('--first-frame-quality', String(firstFrameQuality));
  }
  if (overlayPath) {
    encoderArgs.push('--overlay', overlayPath);
  }
  try {
    execFileSync('python3', encoderArgs, { stdio: ['ignore', 'pipe', 'pipe'] });
  } catch (err) {
    const stderr = err?.stderr ? String(err.stderr).trim() : '';
    throw new Error(
      `Failed to encode animated WebP with encode-webp.py (requires Python 3 + Pillow with WebP support): ${err.message}${stderr ? `\n${stderr}` : ''}`
    );
  }
  return { frameDurationMs, sizeKB: (fs.statSync(outFile).size / 1024).toFixed(1) };
}

async function renderAnimatedWebP(
  browser,
  baseUrl,
  {
    query,
    width,
    height,
    outFile,
    lightOutFile = null,
    omitBackground,
    fps = 12.5,
    frames = 30,
    quality = 80,
    firstFrameQuality = 92,
    alphaQuality = 100,
    method = 5
  }
) {
  const page = await browser.newPage({
    viewport: { width, height },
    deviceScaleFactor: 1
  });

  const errors = [];
  page.on('pageerror', (err) => errors.push(err.message));
  page.on('console', (msg) => {
    if (msg.type() === 'error') errors.push(msg.text());
  });

  const framesDir = fs.mkdtempSync(path.join(os.tmpdir(), 'chibi-3d-frames-'));

  try {
    await page.goto(`${baseUrl}/?${query}`, { waitUntil: 'networkidle' });
    await page.waitForFunction(() => window.__RENDER_READY__ === true, { timeout: 30000 });
    await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));

    const startedAt = Date.now();
    let darkLabelsPath = null;
    let lightLabelsPath = null;

    if (lightOutFile) {
      // Capture static dark & light label layers once, then render the 30 animated 3D frames once
      darkLabelsPath = path.join(framesDir, 'labels-dark.png');
      lightLabelsPath = path.join(framesDir, 'labels-light.png');

      await page.evaluate(
        () =>
          new Promise((resolve) => {
            window.__SET_LABEL_THEME__('dark');
            window.__SET_CAPTURE_LAYER__('labels');
            requestAnimationFrame(() => resolve());
          })
      );
      await page.screenshot({ path: darkLabelsPath, omitBackground: true });

      await page.evaluate(
        () =>
          new Promise((resolve) => {
            window.__SET_LABEL_THEME__('light');
            window.__SET_CAPTURE_LAYER__('labels');
            requestAnimationFrame(() => resolve());
          })
      );
      await page.screenshot({ path: lightLabelsPath, omitBackground: true });

      await page.evaluate(
        () =>
          new Promise((resolve) => {
            window.__SET_CAPTURE_LAYER__('scene');
            requestAnimationFrame(() => resolve());
          })
      );
    }

    for (let f = 0; f < frames; f++) {
      const progress = f / frames;
      await page.evaluate(
        (p) =>
          new Promise((resolve) => {
            window.__SET_ANIM_PROGRESS__(p);
            requestAnimationFrame(() => resolve());
          }),
        progress
      );
      const framePath = path.join(framesDir, `frame-${String(f).padStart(3, '0')}.png`);
      await page.screenshot({ path: framePath, omitBackground });
    }

    const darkRes = encodeWebPFromFrames({
      framesDir,
      outFile,
      fps,
      quality,
      firstFrameQuality,
      alphaQuality,
      method,
      overlayPath: darkLabelsPath
    });
    const elapsedDark = ((Date.now() - startedAt) / 1000).toFixed(1);
    console.log(
      `Rendered animation (${frames} frames @ ${fps}fps [${darkRes.frameDurationMs}ms/f], ${darkRes.sizeKB} KB in ${elapsedDark}s) -> ${outFile}`
    );

    if (lightOutFile) {
      const lightStart = Date.now();
      const lightRes = encodeWebPFromFrames({
        framesDir,
        outFile: lightOutFile,
        fps,
        quality,
        firstFrameQuality,
        alphaQuality,
        method,
        overlayPath: lightLabelsPath
      });
      const elapsedLight = ((Date.now() - lightStart) / 1000).toFixed(1);
      console.log(
        `Encoded light-theme animation (${frames} frames @ ${fps}fps [${lightRes.frameDurationMs}ms/f], ${lightRes.sizeKB} KB in ${elapsedLight}s) -> ${lightOutFile}`
      );
    }
  } finally {
    await page.close();
    fs.rmSync(framesDir, { recursive: true, force: true });
  }

  if (errors.length > 0) {
    console.warn(`Console/page errors while rendering ${path.basename(outFile)}:`, errors);
  }
}

async function main() {
  const server = await createServer({
    root: projectRoot,
    server: { port: 0, host: '127.0.0.1' },
    logLevel: 'error'
  });

  await server.listen();
  const address = server.httpServer.address();
  const baseUrl = `http://127.0.0.1:${address.port}`;

  const executablePath = findChromiumExecutable();
  const pwTmpConfig = path.join(os.tmpdir(), 'chibi-3d-pw-config');
  const pwTmpCache = path.join(os.tmpdir(), 'chibi-3d-pw-cache');
  fs.mkdirSync(pwTmpConfig, { recursive: true });
  fs.mkdirSync(pwTmpCache, { recursive: true });

  const browser = await chromium.launch({
    executablePath,
    headless: true,
    env: {
      ...process.env,
      XDG_CONFIG_HOME: pwTmpConfig,
      XDG_CACHE_HOME: pwTmpCache
    },
    args: [
      '--no-sandbox',
      '--disable-setuid-sandbox',
      '--disable-crash-reporter',
      '--use-gl=angle',
      '--use-angle=swiftshader',
      '--enable-unsafe-swiftshader',
      '--ignore-gpu-blocklist'
    ]
  });

  const profileOnly = process.argv.includes('--profile-only');
  const animOnly = process.argv.includes('--anim-only');
  const staticOnly = process.argv.includes('--static-only');

  try {
    if (!profileOnly && !animOnly) {
      await renderScene(browser, baseUrl, {
        query: 'mode=trio&capture=1&bg=dark',
        width: 1400,
        height: 760,
        outFile: path.join(outputDir, 'preview-trio.png'),
        omitBackground: false
      });
    }

    if (!animOnly) {
      await renderScene(browser, baseUrl, {
        query: 'mode=graph&pattern=layered&days=14&theme=dark&capture=1',
        width: 1600,
        height: 760,
        outFile: path.join(outputDir, 'profile-chibi-3d.png'),
        omitBackground: true
      });
      await renderScene(browser, baseUrl, {
        query: 'mode=graph&pattern=layered&days=14&theme=light&capture=1',
        width: 1600,
        height: 760,
        outFile: path.join(outputDir, 'profile-chibi-3d-light.png'),
        omitBackground: true
      });
    }

    if (!staticOnly) {
      await renderAnimatedWebP(browser, baseUrl, {
        query: 'mode=graph&pattern=layered&days=14&theme=dark&capture=1&dpr=2',
        width: 1200,
        height: 570,
        outFile: path.join(outputDir, 'profile-chibi-3d.webp'),
        lightOutFile: path.join(outputDir, 'profile-chibi-3d-light.webp'),
        omitBackground: true,
        fps: 12.5,
        frames: 30,
        quality: 80,
        firstFrameQuality: 92,
        alphaQuality: 100,
        method: 5
      });
    }

    if (!profileOnly && !animOnly) {
      await renderScene(browser, baseUrl, {
        query: 'mode=graph&pattern=layered&days=14&demoRoyal=1&bg=dark&capture=1',
        width: 1600,
        height: 760,
        outFile: path.join(outputDir, 'preview-royal.png'),
        omitBackground: false
      });
    }
  } finally {
    await browser.close();
    await server.close();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
