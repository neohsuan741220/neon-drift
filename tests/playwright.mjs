import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright';

const TARGET_URL = process.env.TARGET_URL || '';
const PORT = 4179;
const LOCAL_URL = `http://127.0.0.1:${PORT}/`;
const SHOT_DIR = process.env.SHOT_DIR || '/tmp/neon-overdrive-e2e';
fs.mkdirSync(SHOT_DIR, { recursive: true });

function findCachedChromium() {
  const cacheDir = path.join(process.env.HOME || '/home/box', '.cache', 'ms-playwright');
  if (!fs.existsSync(cacheDir)) return undefined;
  const entries = fs.readdirSync(cacheDir).filter((d) => d.startsWith('chromium-')).sort().reverse();
  for (const dir of entries) {
    const candidates = [
      path.join(cacheDir, dir, 'chrome-linux', 'chrome'),
      path.join(cacheDir, dir, 'chrome-linux64', 'chrome'),
    ];
    for (const c of candidates) {
      if (fs.existsSync(c)) return c;
    }
  }
  return undefined;
}

async function waitForServer(url, timeoutMs = 15000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const res = await fetch(url);
      if (res.ok) return;
    } catch {
      // retry
    }
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error(`Preview server did not become ready at ${url}`);
}

async function checkCanvasVariance(page) {
  const pngBuf = await page.screenshot({ type: 'png' });
  const dataUrl = `data:image/png;base64,${pngBuf.toString('base64')}`;
  return page.evaluate(async (src) => {
    const img = new Image();
    img.src = src;
    await new Promise((resolve, reject) => {
      img.onload = resolve;
      img.onerror = reject;
    });
    const tmp = document.createElement('canvas');
    tmp.width = 80;
    tmp.height = 45;
    const ctx = tmp.getContext('2d');
    if (!ctx) return { ok: false, reason: 'no 2d ctx' };
    ctx.drawImage(img, 0, 0, 80, 45);
    const data = ctx.getImageData(0, 0, 80, 45).data;
    let sum = 0;
    let sumSq = 0;
    let nonDark = 0;
    const count = 80 * 45;
    for (let i = 0; i < data.length; i += 4) {
      const lum = 0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2];
      sum += lum;
      sumSq += lum * lum;
      if (lum > 24) nonDark++;
    }
    const mean = sum / count;
    const std = Math.sqrt(Math.max(0, sumSq / count - mean * mean));
    return { ok: nonDark > 250 && std > 15, mean: Number(mean.toFixed(1)), std: Number(std.toFixed(1)), nonDark };
  }, dataUrl);
}

async function checkHudFontSizes(page) {
  return page.evaluate(() => {
    const hud = document.getElementById('hud');
    if (!hud) return { ok: false, minPx: 0, offenders: ['no hud'] };
    const offenders = [];
    let minPx = 999;
    for (const el of hud.querySelectorAll('*')) {
      const style = window.getComputedStyle(el);
      if (style.display === 'none' || style.visibility === 'hidden') continue;
      const directText = Array.from(el.childNodes)
        .filter((n) => n.nodeType === Node.TEXT_NODE)
        .map((n) => n.textContent?.trim() || '')
        .join('');
      if (!directText) continue;
      const px = parseFloat(style.fontSize);
      if (px < minPx) minPx = px;
      if (px < 11) {
        offenders.push(`${el.className || el.tagName}:${px}px ("${directText}")`);
      }
    }
    return { ok: offenders.length === 0, minPx, offenders };
  });
}

async function run() {
  let server = null;
  const url = TARGET_URL || LOCAL_URL;
  if (!TARGET_URL) {
    server = spawn('npx', ['vite', 'preview', '--port', String(PORT), '--strictPort', '--host', '127.0.0.1'], {
      stdio: 'pipe',
    });
    await waitForServer(LOCAL_URL);
  }

  const executablePath = findCachedChromium();
  const browser = await chromium.launch({
    headless: true,
    executablePath,
    args: [
      '--use-gl=angle',
      '--use-angle=swiftshader',
      '--enable-webgl',
      '--ignore-gpu-blocklist',
      '--no-sandbox',
    ],
  });

  const consoleErrors = [];
  const pageErrors = [];

  try {
    // 1. DESKTOP 800x450
    const desktopCtx = await browser.newContext({ viewport: { width: 800, height: 450 } });
    const page = await desktopCtx.newPage();
    page.on('console', (msg) => {
      if (msg.type() === 'error') consoleErrors.push(`[desktop] ${msg.text()}`);
    });
    page.on('pageerror', (err) => pageErrors.push(`[desktop] ${err.message}`));

    await page.goto(url, { waitUntil: 'networkidle' });
    await page.waitForTimeout(900);

    if (!TARGET_URL) {
      await page.screenshot({ path: path.join(SHOT_DIR, 'neon-drift-desktop-title.png') });
    }

    const titleVariance = await checkCanvasVariance(page);
    console.log('Desktop title canvas check:', titleVariance);
    if (!titleVariance.ok) throw new Error(`Canvas variance too low on title: ${JSON.stringify(titleVariance)}`);

    // Start run
    await page.click('#btn-play');
    await page.waitForTimeout(300);

    const fontCheck = await checkHudFontSizes(page);
    console.log('Desktop HUD font check:', fontCheck);
    if (!fontCheck.ok) throw new Error(`HUD font < 11px: ${JSON.stringify(fontCheck)}`);

    await page.keyboard.press('Escape');
    const paused = await page.evaluate(() => window.__NEON_DRIFT__.getSnapshot());
    await page.waitForTimeout(300);
    const frozen = await page.evaluate(() => window.__NEON_DRIFT__.getSnapshot());
    if (paused.phase !== 'paused' || paused.time !== frozen.time || paused.stats.distance !== frozen.stats.distance) throw new Error('Pause did not freeze simulation');
    await page.click('#btn-resume');
    await page.evaluate(() => window.dispatchEvent(new Event('blur')));
    if (await page.evaluate(() => window.__NEON_DRIFT__.getSnapshot().phase) !== 'paused') throw new Error('Blur did not pause');
    await page.click('#btn-resume');
    await page.waitForTimeout(100);
    const countdownVis = await page.locator('#countdown-overlay').isVisible();
    if (!countdownVis) throw new Error('Resume countdown overlay did not appear');
    await page.waitForTimeout(950);

    // Steer + Drift
    await page.keyboard.down('ShiftLeft');
    await page.keyboard.down('ArrowRight');
    await page.waitForTimeout(750);
    const playSnap = await page.evaluate(() => window.__NEON_DRIFT__.getSnapshot());
    console.log('Desktop play snap:', {
      phase: playSnap.phase,
      x: Number(playSnap.player.x.toFixed(2)),
      dist: Math.round(playSnap.stats.distance),
      drifting: playSnap.player.drifting,
      nitro: Number(playSnap.player.nitro.toFixed(1)),
    });
    if (playSnap.phase !== 'playing' || playSnap.stats.distance < 20) {
      throw new Error('Gameplay did not advance properly');
    }
    if (!TARGET_URL) {
      await page.screenshot({ path: path.join(SHOT_DIR, 'neon-drift-desktop-play.png') });
    }
    await page.keyboard.up('ArrowRight');
    await page.keyboard.up('ShiftLeft');

    // Activate Nitro Overdrive
    await page.keyboard.down('Space');
    await page.waitForTimeout(350);
    const nitroSnap = await page.evaluate(() => window.__NEON_DRIFT__.getSnapshot());
    console.log('Desktop nitro snap:', {
      nitroActive: nitroSnap.player.nitroActive,
      speedKmh: Math.round(nitroSnap.player.speed * 3.6),
    });
    if (!nitroSnap.player.nitroActive) {
      throw new Error('Nitro Overdrive did not activate');
    }
    if (!TARGET_URL) {
      await page.screenshot({ path: path.join(SHOT_DIR, 'neon-drift-desktop-nitro.png') });
    }
    await page.keyboard.up('Space');

    // If local full E2E, steer into traffic to verify Garage / Summary screen & Race Again
    if (!TARGET_URL) {
      let reachedGameOver = false;
      for (let step = 0; step < 240; step++) {
        const s = await page.evaluate(() => window.__NEON_DRIFT__.getSnapshot());
        if (s.phase === 'gameover') {
          reachedGameOver = true;
          break;
        }
        // Pick closest upcoming traffic car and steer toward its x
        const ahead = s.traffic
          .filter((c) => c.z < 1 && c.z > -85)
          .sort((a, b) => b.z - a.z)[0];
        if (ahead) {
          const diff = ahead.x - s.player.x;
          await page.keyboard.up('ArrowLeft');
          await page.keyboard.up('ArrowRight');
          if (diff < -0.35) await page.keyboard.down('ArrowLeft');
          else if (diff > 0.35) await page.keyboard.down('ArrowRight');
        }
        await page.waitForTimeout(160);
      }
      await page.keyboard.up('ArrowLeft');
      await page.keyboard.up('ArrowRight');
      console.log('Reached Game Over / Garage:', reachedGameOver);
      if (!reachedGameOver) {
        throw new Error('Did not reach Game Over screen within test window');
      }
      const upgradeCards = await page.locator('.upgrade-card').count();
      console.log('Garage upgrade cards:', upgradeCards);
      if (upgradeCards !== 4) throw new Error(`Expected 4 upgrade cards, got ${upgradeCards}`);

      await page.click('#btn-race-again');
      // With the SDK enabled in the 'local' environment, Race Again may show a midgame ad
      // (run >= 2, 120 s cooldown) before the next run begins; wait for it to finish.
      await page.waitForFunction(() => window.__NEON_DRIFT__.getSnapshot().phase === 'playing', null, { timeout: 15000 }).catch(() => {});
      const restarted = await page.evaluate(() => window.__NEON_DRIFT__.getSnapshot().phase);
      if (restarted !== 'playing') throw new Error('Race Again did not restart gameplay');
    }

    await desktopCtx.close();

    // 2. MOBILE 390x844 (iPhone portrait)
    const mobileCtx = await browser.newContext({
      viewport: { width: 390, height: 844 },
      hasTouch: true,
      isMobile: true,
      deviceScaleFactor: 2,
    });
    const mPage = await mobileCtx.newPage();
    mPage.on('console', (msg) => {
      if (msg.type() === 'error') consoleErrors.push(`[mobile] ${msg.text()}`);
    });
    mPage.on('pageerror', (err) => pageErrors.push(`[mobile] ${err.message}`));

    await mPage.goto(url, { waitUntil: 'networkidle' });
    await mPage.waitForTimeout(600);
    await mPage.tap('#btn-play');
    await mPage.waitForTimeout(300);

    const driftVisible = await mPage.locator('#btn-drift').isVisible();
    const nitroVisible = await mPage.locator('#btn-nitro').isVisible();
    console.log('Mobile touch buttons visible:', { driftVisible, nitroVisible });
    if (!driftVisible || !nitroVisible) throw new Error('Mobile touch controls not visible');

    // Two actual touch contacts: steering owns id 1, DRIFT owns id 2.
    const cdp = await mobileCtx.newCDPSession(mPage);
    const driftBox = await mPage.locator('#btn-drift').boundingBox();
    const nitroBox = await mPage.locator('#btn-nitro').boundingBox();
    if (!driftBox || !nitroBox) throw new Error('Missing touch bounds');
    const steering = { id: 1, x: 80, y: 490 };
    const drifting = { id: 2, x: driftBox.x + driftBox.width / 2, y: driftBox.y + driftBox.height / 2 };
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [steering] });
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [steering, drifting] });
    const shifted = { ...steering, x: 105 };
    const slidOff = { ...drifting, y: drifting.y - 125 };
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [shifted, slidOff] });
    await mPage.waitForTimeout(300);
    const touchSnap = await mPage.evaluate(() => window.__NEON_DRIFT__.getSnapshot());
    if (!touchSnap.player.drifting || touchSnap.player.x <= 0) throw new Error('Simultaneous steering + captured DRIFT failed');
    if (!(await mPage.locator('#btn-drift').getAttribute('class')).includes('pressed')) throw new Error('Drift released when thumb slid off');
    // Drop only the drift thumb, keeping steering. Then use the same thumb for Nitro.
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [shifted] });
    const nitroTouch = { id: 3, x: nitroBox.x + nitroBox.width / 2, y: nitroBox.y + nitroBox.height / 2 };
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [shifted, nitroTouch] });
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [shifted, { ...nitroTouch, y: nitroTouch.y - 120 }] });
    await mPage.waitForTimeout(100);
    if (!(await mPage.evaluate(() => window.__NEON_DRIFT__.getSnapshot().player.nitroActive))) throw new Error('Simultaneous steering + Nitro failed');
    if (!TARGET_URL) await mPage.screenshot({ path: path.join(SHOT_DIR, 'neon-drift-mobile-play.png') });
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    await mPage.tap('#btn-pause');
    await mPage.tap('#btn-pause-title');
    await mPage.tap('#btn-garage');
    if (await mPage.locator('.car-card').count() !== 3) throw new Error('Missing selectable cars');
    const card = mPage.locator('.garage-card');
    const beforeScroll = await card.evaluate(el => el.scrollTop);
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ id: 4, x: 185, y: 640 }] });
    for (const y of [580, 510, 440, 370, 300, 230]) {
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ id: 4, x: 185, y }] });
      await mPage.waitForTimeout(30);
    }
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    await mPage.waitForTimeout(200);
    if (await card.evaluate(el => el.scrollTop) <= beforeScroll) throw new Error('Garage native touch scrolling failed');
    await mPage.locator('#btn-garage-title').scrollIntoViewIfNeeded();
    await mPage.tap('#btn-garage-title');
    await mPage.tap('#btn-play');
    await mPage.waitForSelector('#hud:not(.hidden)', { timeout: 15000 });
    await mPage.waitForTimeout(250);

    const mVariance = await checkCanvasVariance(mPage);
    console.log('Mobile play canvas check:', mVariance);
    if (!mVariance.ok) throw new Error(`Mobile canvas variance too low: ${JSON.stringify(mVariance)}`);

    await mobileCtx.close();

    if (consoleErrors.length > 0 || pageErrors.length > 0) {
      throw new Error(`Errors detected:\nConsole: ${consoleErrors.join('; ')}\nPage: ${pageErrors.join('; ')}`);
    }
    console.log('ALL PLAYWRIGHT E2E CHECKS PASSED (0 console errors, 0 page errors)!');
  } finally {
    await browser.close();
    if (server) server.kill('SIGTERM');
  }
}

run().catch((err) => {
  console.error('E2E FAILED:', err);
  process.exit(1);
});
