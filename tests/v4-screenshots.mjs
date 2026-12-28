import { chromium } from 'playwright';
import { spawn } from 'node:child_process';

const PORT = 4179;
const server = spawn('npx', ['vite', 'preview', '--port', String(PORT), '--strictPort'], {
  cwd: '/workspace/neon-drift',
  stdio: 'ignore',
});

async function waitForServer(url, timeoutMs = 15000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const res = await fetch(url);
      if (res.ok) return;
    } catch {}
    await new Promise(r => setTimeout(r, 200));
  }
  throw new Error('Preview server timed out');
}

try {
  const url = `http://127.0.0.1:${PORT}/`;
  await waitForServer(url);

  const browser = await chromium.launch({
    headless: true,
    args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-webgl', '--ignore-gpu-blocklist'],
  });
  const context = await browser.newContext({ viewport: { width: 1280, height: 720 } });
  const page = await context.newPage();

  const errors = [];
  page.on('console', msg => { if (msg.type() === 'error') errors.push('console: ' + msg.text()); });
  page.on('pageerror', err => errors.push('pageerror: ' + err.message));

  await page.goto(url, { waitUntil: 'networkidle' });
  await page.waitForFunction(() => Boolean(window.__NEON_DRIFT__?.stageDemoView));

  const shots = [
    ['curve', '/workspace/neon-drift-v4-curve.png'],
    ['jump', '/workspace/neon-drift-v4-jump.png'],
    ['laser', '/workspace/neon-drift-v4-laser.png'],
  ];

  for (const [mode, outPath] of shots) {
    await page.evaluate((m) => window.__NEON_DRIFT__.stageDemoView(m), mode);
    await page.waitForTimeout(180);
    await page.screenshot({ path: outPath });
    console.log('CAPTURED:', outPath);
  }

  await browser.close();
  if (errors.length > 0) {
    console.error('ERRORS:', errors);
    process.exit(1);
  }
  console.log('SCREENSHOT_CAPTURE_OK 0 errors');
} finally {
  server.kill('SIGTERM');
}
