import { chromium } from 'playwright';
import { spawn } from 'node:child_process';

const PORT = 4179;
const server = spawn('npx', ['vite', 'preview', '--port', String(PORT), '--strictPort'], {
  cwd: '/workspace/neon-drift',
  stdio: ['ignore', 'pipe', 'pipe'],
});

await new Promise((resolve, reject) => {
  const timeout = setTimeout(() => reject(new Error('Preview server timeout')), 15000);
  const check = (d) => {
    if (String(d).includes(String(PORT))) { clearTimeout(timeout); resolve(); }
  };
  server.stdout.on('data', check);
  server.stderr.on('data', check);
});

const browser = await chromium.launch({
  headless: true,
  args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-webgl', '--ignore-gpu-blocklist'],
});

const results = { desktop: {}, mobile: {} };

try {
  // === DESKTOP 1280x720 ===
  const dCtx = await browser.newContext({ viewport: { width: 1280, height: 720 } });
  const dPage = await dCtx.newPage();
  const dConsoleErrors = [];
  const dPageErrors = [];
  dPage.on('console', (m) => { if (m.type() === 'error') dConsoleErrors.push(m.text()); });
  dPage.on('pageerror', (e) => dPageErrors.push(String(e)));

  await dPage.goto(`http://localhost:${PORT}/`, { waitUntil: 'networkidle' });
  await dPage.waitForTimeout(450);

  // Check Garage & SVG car previews
  await dPage.click('#btn-garage');
  await dPage.waitForTimeout(250);
  const carCardCount = await dPage.locator('.car-card').count();
  const carSvgCount = await dPage.locator('.car-preview-svg').count();
  await dPage.click('#btn-garage-title');
  await dPage.waitForTimeout(200);

  // Start Gameplay
  await dPage.click('#btn-play');
  await dPage.waitForTimeout(300);

  // Steer + Drift to charge Nitro
  await dPage.keyboard.down('KeyD');
  await dPage.keyboard.down('ShiftLeft');
  await dPage.waitForTimeout(900);
  await dPage.keyboard.up('ShiftLeft');
  await dPage.keyboard.up('KeyD');
  await dPage.waitForTimeout(300);

  // Desktop gameplay screenshot
  await dPage.screenshot({ path: '/workspace/neon-drift-v3-desktop.png' });

  // Verify Pause + Mute in Pause + Resume Countdown
  await dPage.click('#btn-pause');
  await dPage.waitForTimeout(200);
  const pauseVisible = await dPage.locator('#pause-overlay').isVisible();
  const pauseMuteVisible = await dPage.locator('#btn-pause-mute').isVisible();
  await dPage.click('#btn-resume');
  await dPage.waitForTimeout(150);
  const countdownVisible = await dPage.locator('#countdown-overlay').isVisible();
  await dPage.waitForTimeout(900);

  // Steer toward traffic to cleanly reach Game Over screen
  let phase = 'playing';
  for (let step = 0; step < 90; step++) {
    const s = await dPage.evaluate(() => window.__NEON_DRIFT__.getSnapshot());
    phase = s.phase;
    if (phase === 'gameover') break;
    const ahead = s.traffic
      .filter((c) => c.z < 1 && c.z > -85)
      .sort((a, b) => b.z - a.z)[0];
    if (ahead) {
      const diff = ahead.x - s.player.x;
      await dPage.keyboard.up('ArrowLeft');
      await dPage.keyboard.up('ArrowRight');
      if (diff < -0.35) await dPage.keyboard.down('ArrowLeft');
      else if (diff > 0.35) await dPage.keyboard.down('ArrowRight');
    }
    await dPage.waitForTimeout(150);
  }
  await dPage.keyboard.up('ArrowLeft');
  await dPage.keyboard.up('ArrowRight');
  await dPage.waitForTimeout(350);

  // Desktop Game Over screenshot
  await dPage.screenshot({ path: '/workspace/neon-drift-v3-gameover.png' });

  const dSnap = await dPage.evaluate(() => window.__NEON_DRIFT__.getSnapshot());
  const dSdk = await dPage.evaluate(() => window.__NEON_DRIFT__.getSdkStatus());
  results.desktop = {
    consoleErrors: dConsoleErrors,
    pageErrors: dPageErrors,
    carCardCount,
    carSvgCount,
    pauseVisible,
    pauseMuteVisible,
    countdownVisible,
    finalPhase: phase,
    deathCause: dSnap.deathCause,
    distance: Math.round(dSnap.stats.distance),
    sdkStatus: dSdk,
  };
  await dCtx.close();

  // === MOBILE 390x844 ===
  const mCtx = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
  const mPage = await mCtx.newPage();
  const mConsoleErrors = [];
  const mPageErrors = [];
  mPage.on('console', (m) => { if (m.type() === 'error') mConsoleErrors.push(m.text()); });
  mPage.on('pageerror', (e) => mPageErrors.push(String(e)));

  await mPage.goto(`http://localhost:${PORT}/`, { waitUntil: 'networkidle' });
  await mPage.waitForTimeout(450);
  await mPage.click('#btn-play');
  await mPage.waitForTimeout(900);
  await mPage.screenshot({ path: '/workspace/neon-drift-v3-mobile.png' });

  const mSnap = await mPage.evaluate(() => window.__NEON_DRIFT__.getSnapshot());
  results.mobile = {
    consoleErrors: mConsoleErrors,
    pageErrors: mPageErrors,
    phase: mSnap.phase,
    distance: Math.round(mSnap.stats.distance),
  };
  await mCtx.close();

  console.log('V3_E2E_RESULTS:', JSON.stringify(results, null, 2));
  if (dConsoleErrors.length || dPageErrors.length || mConsoleErrors.length || mPageErrors.length) {
    process.exit(1);
  }
  if (phase !== 'gameover') {
    throw new Error('Did not reach gameover for screenshot');
  }
} finally {
  await browser.close();
  server.kill();
}
