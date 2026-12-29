import { chromium } from 'playwright';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const OUT_DIR = '/workspace/neon-drift-v4-pass2';
fs.mkdirSync(OUT_DIR, { recursive: true });

const PORT = 4179;
const server = spawn('npx', ['vite', 'preview', '--port', String(PORT), '--strictPort'], {
  cwd: '/workspace/neon-drift',
  stdio: ['ignore', 'pipe', 'pipe'],
});

await new Promise((resolve, reject) => {
  const timer = setTimeout(() => reject(new Error('vite preview timeout')), 15000);
  server.stdout.on('data', (d) => {
    if (d.toString().includes(String(PORT))) {
      clearTimeout(timer);
      resolve();
    }
  });
  server.stderr.on('data', (d) => {
    if (d.toString().includes(String(PORT))) {
      clearTimeout(timer);
      resolve();
    }
  });
});

const consoleErrors = [];
const pageErrors = [];
const metrics = {};

const browser = await chromium.launch({
  args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-webgl', '--ignore-gpu-blocklist'],
});

try {
  // 1. Desktop (1280x720)
  const desktopCtx = await browser.newContext({ viewport: { width: 1280, height: 720 } });
  const dPage = await desktopCtx.newPage();
  dPage.on('console', (m) => { if (m.type() === 'error') consoleErrors.push('[desktop] ' + m.text()); });
  dPage.on('pageerror', (e) => pageErrors.push('[desktop] ' + e.message));

  await dPage.goto(`http://localhost:${PORT}/`, { waitUntil: 'networkidle' });
  await dPage.waitForSelector('#btn-play');
  await dPage.click('#btn-play');
  await dPage.waitForTimeout(400);

  // Stage jump / blockade view & laser view
  await dPage.evaluate(() => window.__NEON_DRIFT__.stageDemoView('jump'));
  await dPage.waitForTimeout(200);
  await dPage.screenshot({ path: path.join(OUT_DIR, 'desktop-ramp-overfly.png') });

  await dPage.evaluate(() => window.__NEON_DRIFT__.stageDemoView('laser'));
  await dPage.waitForTimeout(200);
  await dPage.screenshot({ path: path.join(OUT_DIR, 'desktop-laser.png') });

  metrics.desktopSdk = await dPage.evaluate(() => window.__NEON_DRIFT__.getSdkStatus());
  await desktopCtx.close();

  // 2. Mobile Portrait (390x844)
  const mobileCtx = await browser.newContext({
    viewport: { width: 390, height: 844 },
    hasTouch: true,
    isMobile: true,
  });
  const mPage = await mobileCtx.newPage();
  mPage.on('console', (m) => { if (m.type() === 'error') consoleErrors.push('[mobile] ' + m.text()); });
  mPage.on('pageerror', (e) => pageErrors.push('[mobile] ' + e.message));

  await mPage.goto(`http://localhost:${PORT}/`, { waitUntil: 'networkidle' });
  await mPage.waitForSelector('#btn-play');
  await mPage.click('#btn-play');
  await mPage.waitForTimeout(400);

  // Stage curve + sector event view and force zero-shield danger pill visible for worst-case HUD height check
  await mPage.evaluate(() => {
    window.__NEON_DRIFT__.stageDemoView('curve');
    document.getElementById('hud-sector-event')?.classList.remove('hidden');
    document.getElementById('hud-curve')?.classList.remove('hidden');
    document.getElementById('hud-danger')?.classList.remove('hidden');
  });
  await mPage.waitForTimeout(200);
  await mPage.screenshot({ path: path.join(OUT_DIR, 'mobile-sector-curve.png') });

  metrics.mobileHudBounds = await mPage.evaluate(() => {
    const r = (id) => {
      const el = document.getElementById(id);
      if (!el || el.classList.contains('hidden')) return null;
      const b = el.getBoundingClientRect();
      return { top: Math.round(b.top), bottom: Math.round(b.bottom), left: Math.round(b.left), right: Math.round(b.right), height: Math.round(b.height) };
    };
    const stack = document.querySelector('.hud-center-stack')?.getBoundingClientRect();
    const bottom = document.querySelector('.hud-bottom')?.getBoundingClientRect();
    return {
      mission: r('mission-hud'),
      sector: r('hud-sector-event'),
      curve: r('hud-curve'),
      danger: r('hud-danger'),
      centerStackBottom: stack ? Math.round(stack.bottom) : null,
      hudBottomTop: bottom ? Math.round(bottom.top) : null,
    };
  });

  // Outer lane view (normal gameplay, no forced danger pill)
  await mPage.evaluate(() => {
    window.__NEON_DRIFT__.stageDemoView('laser');
    document.getElementById('hud-danger')?.classList.add('hidden');
  });
  await mPage.waitForTimeout(200);
  await mPage.screenshot({ path: path.join(OUT_DIR, 'mobile-outer-lane.png') });

  // Trigger Game Over cleanly via Garage or playing until crash — let's test real Game Over by opening garage & also simulating gameover overlay
  // Start fresh run and steer into traffic or open garage? Better: inspect actual Game Over layout with run summary visible!
  // Return to title -> open Garage so all 3 car cards + 4 upgrade cards are genuinely rendered,
  // then show the run summary + v4 stats to verify sticky RACE AGAIN at the bottom of the full card!
  await mPage.goto(`http://localhost:${PORT}/`, { waitUntil: 'networkidle' });
  await mPage.waitForSelector('#btn-garage');
  await mPage.click('#btn-garage');
  await mPage.waitForTimeout(200);
  await mPage.evaluate(() => {
    document.getElementById('garage-kicker').textContent = 'RUN COMPLETE';
    document.getElementById('run-summary')?.classList.remove('hidden');
    document.getElementById('go-highlights')?.classList.remove('hidden');
    document.getElementById('go-score').textContent = '14,820';
    document.getElementById('go-best').textContent = '14,820';
    document.getElementById('go-dist').textContent = '1,640 m';
    document.getElementById('go-earned').textContent = '+₵ 245';
    const v4 = document.getElementById('go-v4-stats');
    if (v4) {
      v4.classList.remove('hidden');
      v4.innerHTML = '<span class="v4-stat-pill"><b>3</b> Apex Drifts</span><span class="v4-stat-pill"><b>2</b> Overflies</span><span class="v4-stat-pill"><b>1</b> Sectors Cleared</span>';
    }
  });
  await mPage.waitForTimeout(200);
  await mPage.screenshot({ path: path.join(OUT_DIR, 'mobile-gameover.png') });

  metrics.mobileRaceAgainBounds = await mPage.evaluate(() => {
    const b = document.getElementById('btn-race-again')?.getBoundingClientRect();
    return b ? { top: Math.round(b.top), bottom: Math.round(b.bottom), inViewport: b.top >= 0 && b.bottom <= window.innerHeight } : null;
  });

  await mobileCtx.close();

  console.log('METRICS:', JSON.stringify(metrics, null, 2));
  console.log('CONSOLE_ERRORS:', consoleErrors.length, consoleErrors);
  console.log('PAGE_ERRORS:', pageErrors.length, pageErrors);

  if (consoleErrors.length > 0 || pageErrors.length > 0) {
    process.exitCode = 1;
  }
  if (!metrics.mobileHudBounds?.centerStackBottom || metrics.mobileHudBounds.centerStackBottom >= 420) {
    console.error('FAIL: mobile HUD centerStackBottom too low:', metrics.mobileHudBounds?.centerStackBottom);
    process.exitCode = 1;
  }
  if (!metrics.mobileRaceAgainBounds?.inViewport) {
    console.error('FAIL: mobile RACE AGAIN button not in viewport without scroll:', metrics.mobileRaceAgainBounds);
    process.exitCode = 1;
  }
} finally {
  await browser.close();
  server.kill('SIGTERM');
}
