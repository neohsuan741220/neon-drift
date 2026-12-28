import './style.css';
import { NeonAudioEngine } from './audio';
import { NeonSceneRenderer } from './render/scene';
import { SpeedLineOverlay } from './render/speedLines';
import { NeonDriftSim } from './sim/simulation';
import {
  NITRO_MIN_ACTIVATE,
  ZONE_PALETTES,
  type InputState,
  type SaveData,
  type SimEvent,
  type SimSnapshot,
} from './sim/types';
import { UPGRADE_SPECS, getUpgradeCost } from './sim/upgrades';
import { applyRunResult, loadSave, purchaseUpgrade, writeSave } from './storage';

const webglCanvas = document.getElementById('webgl-canvas') as HTMLCanvasElement;
const fxCanvas = document.getElementById('fx-canvas') as HTMLCanvasElement;
const hudEl = document.getElementById('hud') as HTMLElement;
const titleOverlay = document.getElementById('title-overlay') as HTMLElement;
const gameoverOverlay = document.getElementById('gameover-overlay') as HTMLElement;

const hudScore = document.getElementById('hud-score') as HTMLElement;
const hudCombo = document.getElementById('hud-combo') as HTMLElement;
const hudDist = document.getElementById('hud-dist') as HTMLElement;
const hudZone = document.getElementById('hud-zone') as HTMLElement;
const hudShields = document.getElementById('hud-shields') as HTMLElement;
const hudCredits = document.getElementById('hud-credits') as HTMLElement;
const hudSpeed = document.getElementById('hud-speed') as HTMLElement;
const hudNitroFill = document.getElementById('hud-nitro-fill') as HTMLElement;
const hudNitroStatus = document.getElementById('hud-nitro-status') as HTMLElement;
const calloutLayer = document.getElementById('callout-layer') as HTMLElement;

const titleBest = document.getElementById('title-best') as HTMLElement;
const btnPlay = document.getElementById('btn-play') as HTMLButtonElement;
const btnMute = document.getElementById('btn-mute') as HTMLButtonElement;
const btnTitleMute = document.getElementById('btn-title-mute') as HTMLButtonElement;
const btnDrift = document.getElementById('btn-drift') as HTMLButtonElement;
const btnNitro = document.getElementById('btn-nitro') as HTMLButtonElement;
const btnRaceAgain = document.getElementById('btn-race-again') as HTMLButtonElement;

const goBank = document.getElementById('go-bank') as HTMLElement;
const goScore = document.getElementById('go-score') as HTMLElement;
const goBest = document.getElementById('go-best') as HTMLElement;
const goDist = document.getElementById('go-dist') as HTMLElement;
const goEarned = document.getElementById('go-earned') as HTMLElement;
const goHighlights = document.getElementById('go-highlights') as HTMLElement;
const upgradeGrid = document.getElementById('upgrade-grid') as HTMLElement;

let save: SaveData = loadSave();
const sim = new NeonDriftSim(save.upgrades);
const sceneRenderer = new NeonSceneRenderer(webglCanvas);
const speedLines = new SpeedLineOverlay(fxCanvas);
const audio = new NeonAudioEngine(save.muted);

// Input state
const keys = new Set<string>();
let touchSteer = 0;
let touchDrift = false;
let touchNitro = false;
let activeDragPointerId: number | null = null;
let dragLastX = 0;
let lastPhase = sim.getSnapshot().phase;

function syncMuteButtons(): void {
  const label = save.muted ? 'SFX OFF' : 'SFX ON';
  btnMute.textContent = label;
  btnTitleMute.textContent = label;
}

function toggleMute(): void {
  audio.unlock();
  save = { ...save, muted: !save.muted };
  audio.setMuted(save.muted);
  writeSave(save);
  syncMuteButtons();
}

function syncTitleBest(): void {
  if (save.bestScore > 0 || save.credits > 0) {
    titleBest.textContent = `BEST ${save.bestScore.toLocaleString()} · ₵ ${save.credits.toLocaleString()}`;
    titleBest.classList.remove('hidden');
  } else {
    titleBest.classList.add('hidden');
  }
}

function pushCallout(text: string, variant: 'default' | 'smash' | 'danger' | 'zone' = 'default'): void {
  const badge = document.createElement('div');
  badge.className = `callout-badge ${variant === 'default' ? '' : variant}`.trim();
  badge.textContent = text;
  calloutLayer.appendChild(badge);
  while (calloutLayer.children.length > 3) {
    calloutLayer.removeChild(calloutLayer.firstChild!);
  }
  window.setTimeout(() => {
    badge.remove();
  }, 960);
}

function renderUpgradeGrid(): void {
  upgradeGrid.innerHTML = '';
  for (const spec of UPGRADE_SPECS) {
    const lv = save.upgrades[spec.key];
    const cost = getUpgradeCost(spec.key, lv);

    const card = document.createElement('div');
    card.className = 'upgrade-card';

    const info = document.createElement('div');
    info.className = 'upgrade-info';

    const nameEl = document.createElement('div');
    nameEl.className = 'upgrade-name';
    nameEl.textContent = `${spec.name} LV.${lv}`;

    const descEl = document.createElement('div');
    descEl.className = 'upgrade-desc';
    descEl.textContent = spec.shortDesc;

    const pips = document.createElement('div');
    pips.className = 'upgrade-pips';
    for (let i = 1; i <= spec.maxLevel; i++) {
      const pip = document.createElement('div');
      pip.className = `upgrade-pip ${i <= lv ? 'filled' : ''}`.trim();
      pips.appendChild(pip);
    }

    info.append(nameEl, descEl, pips);

    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'upgrade-btn';
    if (cost === null) {
      btn.textContent = 'MAXED';
      btn.disabled = true;
    } else {
      btn.textContent = `₵ ${cost}`;
      btn.disabled = save.credits < cost;
      btn.addEventListener('click', () => {
        audio.unlock();
        const res = purchaseUpgrade(save, spec.key);
        if (res.purchased) {
          save = res.save;
          sim.setUpgrades(save.upgrades);
          goBank.textContent = `₵ ${save.credits.toLocaleString()}`;
          renderUpgradeGrid();
          syncTitleBest();
        }
      });
    }

    card.append(info, btn);
    upgradeGrid.appendChild(card);
  }
}

function showGameOver(snap: SimSnapshot): void {
  save = applyRunResult(save, snap.stats.score, snap.stats.distance, snap.stats.creditsEarned);
  syncTitleBest();

  goBank.textContent = `₵ ${save.credits.toLocaleString()}`;
  goScore.textContent = Math.floor(snap.stats.score).toLocaleString();
  goBest.textContent = save.bestScore.toLocaleString();
  goDist.textContent = `${Math.floor(snap.stats.distance).toLocaleString()} m`;
  goEarned.textContent = `+₵ ${snap.stats.creditsEarned.toLocaleString()}`;
  goHighlights.textContent = `Near Misses: ${snap.stats.nearMisses} · Smashes: ${snap.stats.smashes} · Max Combo: x${snap.stats.maxCombo}`;

  renderUpgradeGrid();
  hudEl.classList.add('hidden');
  gameoverOverlay.classList.remove('hidden');
}

function startRace(): void {
  audio.unlock();
  calloutLayer.innerHTML = '';
  sim.setUpgrades(save.upgrades);
  sim.startRun();
  lastPhase = 'playing';
  titleOverlay.classList.add('hidden');
  gameoverOverlay.classList.add('hidden');
  hudEl.classList.remove('hidden');
}

function buildInput(): InputState {
  let keySteer = 0;
  if (keys.has('ArrowLeft') || keys.has('KeyA')) keySteer -= 1;
  if (keys.has('ArrowRight') || keys.has('KeyD')) keySteer += 1;

  const steer = keySteer !== 0 ? keySteer : touchSteer;
  const drift =
    touchDrift ||
    keys.has('ShiftLeft') ||
    keys.has('ShiftRight') ||
    keys.has('ArrowDown') ||
    keys.has('KeyS');
  const nitro =
    touchNitro || keys.has('Space') || keys.has('ArrowUp') || keys.has('KeyW');

  return { steer, drift, nitro };
}

function handleSimEvents(events: readonly SimEvent[]): void {
  audio.handleEvents(events);
  for (const ev of events) {
    if (ev.type === 'nearMiss') {
      pushCallout(`NEAR MISS! +${ev.points}`, 'default');
    } else if (ev.type === 'smash') {
      pushCallout(`SMASH! +${ev.points}`, 'smash');
    } else if (ev.type === 'boostPad') {
      pushCallout(`BOOST PAD! +${ev.points}`, 'default');
    } else if (ev.type === 'nitroStart') {
      pushCallout('NITRO OVERDRIVE!', 'smash');
    } else if (ev.type === 'shieldBreak') {
      pushCallout('SHIELD BREAK!', 'danger');
    } else if (ev.type === 'zoneChange') {
      pushCallout(`ZONE ${ev.zoneIndex + 1} · ${ev.zoneName}`, 'zone');
    }
  }
}

function updateHud(snap: SimSnapshot): void {
  const p = snap.player;
  hudScore.textContent = Math.floor(snap.stats.score).toLocaleString();
  hudDist.textContent = `${Math.floor(snap.stats.distance).toLocaleString()} m`;
  hudZone.textContent = ZONE_PALETTES[snap.zoneIndex % ZONE_PALETTES.length].name;
  hudSpeed.textContent = String(Math.round(p.speed * 3.6));
  hudCredits.textContent = `₵ ${(save.credits + snap.stats.creditsEarned).toLocaleString()}`;

  if (snap.combo > 1) {
    hudCombo.textContent = `x${snap.combo}`;
    hudCombo.classList.remove('hidden');
  } else {
    hudCombo.classList.add('hidden');
  }

  // Shield pips
  if (hudShields.childElementCount !== p.maxShields) {
    hudShields.innerHTML = '';
    for (let i = 0; i < p.maxShields; i++) {
      const pip = document.createElement('div');
      pip.className = 'shield-pip';
      hudShields.appendChild(pip);
    }
  }
  for (let i = 0; i < p.maxShields; i++) {
    const pip = hudShields.children[i];
    if (pip) pip.classList.toggle('active', i < p.shields);
  }

  // Nitro bar
  const pct = Math.max(0, Math.min(100, (p.nitro / p.nitroCapacity) * 100));
  const ready = p.nitro >= NITRO_MIN_ACTIVATE && !p.nitroActive;
  hudNitroFill.style.width = `${pct.toFixed(1)}%`;
  hudNitroFill.classList.toggle('ready', ready);
  hudNitroFill.classList.toggle('active', p.nitroActive);

  hudNitroStatus.classList.toggle('ready', ready);
  hudNitroStatus.classList.toggle('active', p.nitroActive);
  hudNitroStatus.textContent = p.nitroActive ? 'OVERDRIVE!' : ready ? 'READY' : 'CHARGE';

  btnNitro.classList.toggle('ready', ready);
  btnNitro.classList.toggle('active', p.nitroActive);
}

// Event listeners
btnPlay.addEventListener('click', startRace);
btnRaceAgain.addEventListener('click', startRace);
btnMute.addEventListener('click', toggleMute);
btnTitleMute.addEventListener('click', toggleMute);

window.addEventListener('keydown', (e) => {
  if (['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Space'].includes(e.code)) {
    e.preventDefault();
  }
  audio.unlock();
  keys.add(e.code);

  // Quick Enter/Space start from Title or Game Over
  if (e.code === 'Enter') {
    const phase = sim.getSnapshot().phase;
    if (phase === 'title' || phase === 'gameover') {
      startRace();
    }
  }
});

window.addEventListener('keyup', (e) => {
  keys.delete(e.code);
});

// Touch / Pointer drag steering on the WebGL canvas
webglCanvas.addEventListener('pointerdown', (e) => {
  audio.unlock();
  if (sim.getSnapshot().phase !== 'playing') return;
  activeDragPointerId = e.pointerId;
  dragLastX = e.clientX;
  webglCanvas.setPointerCapture(e.pointerId);
});

webglCanvas.addEventListener('pointermove', (e) => {
  if (activeDragPointerId !== e.pointerId) return;
  const dx = e.clientX - dragLastX;
  dragLastX = e.clientX;
  const sensitivity = Math.max(40, window.innerWidth * 0.14);
  touchSteer = Math.max(-1, Math.min(1, touchSteer + dx / sensitivity));
});

const releaseDrag = (e: PointerEvent) => {
  if (activeDragPointerId === e.pointerId) {
    activeDragPointerId = null;
    touchSteer = 0;
  }
};
webglCanvas.addEventListener('pointerup', releaseDrag);
webglCanvas.addEventListener('pointercancel', releaseDrag);

// Ergonomic mobile DRIFT & NITRO buttons
btnDrift.addEventListener('pointerdown', (e) => {
  e.preventDefault();
  audio.unlock();
  touchDrift = true;
  btnDrift.classList.add('pressed');
});
const releaseDrift = () => {
  touchDrift = false;
  btnDrift.classList.remove('pressed');
};
btnDrift.addEventListener('pointerup', releaseDrift);
btnDrift.addEventListener('pointercancel', releaseDrift);
btnDrift.addEventListener('pointerleave', releaseDrift);

btnNitro.addEventListener('pointerdown', (e) => {
  e.preventDefault();
  audio.unlock();
  touchNitro = true;
});
const releaseNitro = () => {
  touchNitro = false;
};
btnNitro.addEventListener('pointerup', releaseNitro);
btnNitro.addEventListener('pointercancel', releaseNitro);
btnNitro.addEventListener('pointerleave', releaseNitro);

// Resize handling
function handleResize(): void {
  const w = window.innerWidth;
  const h = window.innerHeight;
  sceneRenderer.resize(w, h);
  speedLines.resize(w, h);
}
window.addEventListener('resize', handleResize);
handleResize();
syncMuteButtons();
syncTitleBest();

// Expose read-only inspection hook for automated E2E verification
(window as unknown as Record<string, unknown>).__NEON_DRIFT__ = {
  getSnapshot: () => sim.getSnapshot(),
  getSave: () => save,
};

// Main loop
let lastTime = performance.now();
function frame(now: number): void {
  const rawDt = Math.min(0.1, Math.max(0, (now - lastTime) / 1000));
  lastTime = now;

  // Gently decay touch steer toward 0 when finger stops moving so car doesn't stay stuck
  if (activeDragPointerId !== null) {
    touchSteer *= Math.pow(0.08, rawDt);
    if (Math.abs(touchSteer) < 0.02) touchSteer = 0;
  }

  const input = buildInput();
  const events = sim.step(rawDt, input);
  const snap = sim.getSnapshot();

  if (events.length > 0) {
    handleSimEvents(events);
  }

  if (snap.phase === 'playing') {
    updateHud(snap);
  } else if (snap.phase === 'gameover' && lastPhase === 'playing') {
    showGameOver(snap);
  }
  lastPhase = snap.phase;

  audio.update(rawDt, snap.phase, snap.player.speed * 3.6, snap.player.drifting, snap.player.nitroActive);
  sceneRenderer.render(snap, rawDt);
  speedLines.render(
    rawDt,
    snap.player.speed * 3.6,
    snap.player.nitroActive,
    snap.flashColor,
    snap.flashAlpha
  );

  requestAnimationFrame(frame);
}

requestAnimationFrame(frame);
