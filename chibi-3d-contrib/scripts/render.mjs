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

  try {
    if (!profileOnly) {
      await renderScene(browser, baseUrl, {
        query: 'mode=trio&capture=1&bg=dark',
        width: 1400,
        height: 760,
        outFile: path.join(outputDir, 'preview-trio.png'),
        omitBackground: false
      });
    }

    await renderScene(browser, baseUrl, {
      query: 'mode=graph&pattern=layered&days=14&capture=1',
      width: 1600,
      height: 680,
      outFile: path.join(outputDir, 'profile-chibi-3d.png'),
      omitBackground: true
    });

    if (!profileOnly) {
      await renderScene(browser, baseUrl, {
        query: 'mode=graph&pattern=layered&days=14&demoRoyal=1&bg=dark&capture=1',
        width: 1600,
        height: 680,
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
