import './style.css';
import { NeonAudioEngine } from './audio';
import { NeonSceneRenderer } from './render/scene';
import { SpeedLineOverlay } from './render/speedLines';
import { DrivingInput } from './input';
import { advanceTutorial, type TutorialStep } from './onboarding';
import { COMBO_DURATION, NeonDriftSim } from './sim/simulation';
import {
  NITRO_MIN_ACTIVATE,
  ZONE_PALETTES,
  type SaveData,
  type SimEvent,
  type SimSnapshot,
} from './sim/types';
import { CAR_PROFILES, UPGRADE_SPECS, getUpgradeCost, nitroThresholdPercent, upgradeStatsText } from './sim/upgrades';
import { applyRunResult, loadSave, purchaseUpgrade, selectCar, writeSave } from './storage';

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
const sim = new NeonDriftSim(save.upgrades, 20261228, save.selectedCar);
const sceneRenderer = new NeonSceneRenderer(webglCanvas);
const speedLines = new SpeedLineOverlay(fxCanvas);
const audio = new NeonAudioEngine(save.muted);

const inputController = new DrivingInput(webglCanvas, btnDrift, btnNitro,
  () => sim.getSnapshot().phase === 'playing', () => audio.unlock());
const pauseOverlay = element('pause-overlay');
const missionHud = element('mission-hud');
const onboarding = element('onboarding');
let tutorialStep: TutorialStep = 3;
let tutorialStartX = 0;

function setTutorialStep(step: TutorialStep): void {
  tutorialStep = step;
  if (step === 3 && !save.tutorialSeen) {
    save = { ...save, tutorialSeen: true };
    writeSave(save);
  }
  onboarding.classList.toggle('hidden', step === 3);
}

element('btn-skip-tutorial').addEventListener('click', () => {
  setTutorialStep(advanceTutorial(tutorialStep, 0, [], true));
});
let lastPhase = sim.getSnapshot().phase;

function element(id: string): HTMLElement {
  const node = document.getElementById(id);
  if (!node) throw new Error(`Missing UI element: ${id}`);
  return node;
}

function setPaused(paused: boolean): void {
  if (paused) sim.pause(); else sim.resume();
  const active = sim.getSnapshot().phase === 'paused';
  inputController.clear();
  audio.setPaused(active);
  pauseOverlay.classList.toggle('hidden', !active);
  if (active) element('btn-resume').focus();
}

function toTitle(): void {
  inputController.clear();
  sim.returnToTitle();
  audio.setPaused(false);
  pauseOverlay.classList.add('hidden');
  gameoverOverlay.classList.add('hidden');
  hudEl.classList.add('hidden');
  titleOverlay.classList.remove('hidden');
  lastPhase = 'title';
  syncTitleBest();
}

function renderCars(): void {
  const grid = element('car-grid');
  grid.replaceChildren();
  for (const id of ['apex', 'razor', 'titan'] as const) {
    const car = CAR_PROFILES[id];
    const card = document.createElement('div');
    card.className = 'car-card';
    card.style.setProperty('--car-color', `#${car.color.toString(16).padStart(6, '0')}`);
    const name = document.createElement('strong');
    name.textContent = car.name;
    const desc = document.createElement('p');
    desc.textContent = car.description;
    const button = document.createElement('button');
    button.className = 'upgrade-btn';
    const owned = save.unlockedCars.includes(id);
    button.textContent = save.selectedCar === id ? 'SELECTED' : owned ? 'SELECT' : `UNLOCK ₵ ${car.cost}`;
    button.disabled = save.selectedCar === id || (!owned && save.credits < car.cost);
    button.addEventListener('click', () => {
      save = selectCar(save, id);
      sim.setCar(save.selectedCar);
      goBank.textContent = `₵ ${save.credits.toLocaleString()}`;
      renderCars();
      renderUpgradeGrid();
      syncTitleBest();
    });
    card.append(name, desc, button);
    grid.append(card);
  }
}

function openGarage(): void {
  titleOverlay.classList.add('hidden');
  element('garage-kicker').textContent = 'BUILD YOUR NEXT RUN';
  element('run-summary').classList.add('hidden');
  goHighlights.classList.add('hidden');
  element('death-cause').textContent = '';
  element('garage-missions').textContent = 'Three fresh missions await on your next run.';
  goBank.textContent = `₵ ${save.credits.toLocaleString()}`;
  renderCars();
  renderUpgradeGrid();
  gameoverOverlay.classList.remove('hidden');
}

function syncMuteButtons(): void {
  const label = save.muted ? 'AUDIO OFF' : 'AUDIO ON';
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
    descEl.textContent = upgradeStatsText(spec.key, save.upgrades, save.selectedCar);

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
          renderCars();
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

  element('garage-kicker').textContent = 'RUN COMPLETE';
  element('run-summary').classList.remove('hidden');
  goHighlights.classList.remove('hidden');
  element('death-cause').textContent = snap.deathCause ?? '';
  element('garage-missions').textContent = snap.missions.map(m => `${m.completed ? '✓' : '○'} ${m.label}: ${Math.floor(m.progress)}/${m.target} · ${m.completed ? '+' : 'reward '}₵${m.reward}`).join(' • ');
  renderCars();
  renderUpgradeGrid();
  hudEl.classList.add('hidden');
  gameoverOverlay.classList.remove('hidden');
}

function startRace(): void {
  inputController.clear();
  audio.setPaused(false);
  audio.unlock();
  pauseOverlay.classList.add('hidden');
  tutorialStep = save.tutorialSeen ? 3 : 0;
  calloutLayer.innerHTML = '';
  sim.setUpgrades(save.upgrades);
  sim.setCar(save.selectedCar);
  sim.startRun(undefined, save.runsStarted);
  tutorialStartX = sim.getSnapshot().player.x;
  save = { ...save, runsStarted: save.runsStarted + 1 };
  writeSave(save);
  lastPhase = 'playing';
  titleOverlay.classList.add('hidden');
  gameoverOverlay.classList.add('hidden');
  hudEl.classList.remove('hidden');
}

function handleSimEvents(events: readonly SimEvent[]): void {
  audio.handleEvents(events);
  for (const ev of events) {
    if (ev.type === 'nearMiss') {
      pushCallout(`${ev.tier}! +${ev.points}`, 'default');
    } else if (ev.type === 'nitroWarning') {
      pushCallout('NITRO ENDING — FIND A GAP!', 'danger');
    } else if (ev.type === 'driftRelease') {
      pushCallout(ev.nitro > 0 ? `CLEAN DRIFT! +${Math.round(ev.nitro)} NITRO` : 'CLEAN DRIFT! COMBO +1');
    } else if (ev.type === 'missionComplete') {
      pushCallout(`MISSION! +₵${ev.reward}`, 'smash');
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
  hudCredits.textContent = `RUN ₵ ${snap.stats.creditsEarned.toLocaleString()}`;

  if (snap.combo > 1) {
    hudCombo.textContent = `x${snap.combo}`;
    hudCombo.classList.remove('hidden');
  } else {
    hudCombo.classList.add('hidden');
  }

  element('combo-decay').style.width = `${snap.comboTimer / COMBO_DURATION * 100}%`;
  missionHud.textContent = snap.missions.map(m => `${m.completed ? '✓' : '○'} ${m.label} ${Math.floor(m.progress)}/${m.target}`).join(' · ');
  const cues = ['1 / 3 · STEER: drag left/right or A / D. You accelerate automatically.', '2 / 3 · DRIFT: hold DRIFT / Shift while steering. Straighten to finish!', '3 / 3 · NITRO: tap NITRO / Space, then hit a target to smash it!'];
  onboarding.classList.toggle('hidden', tutorialStep === 3);
  element('onboarding-cue').textContent = cues[tutorialStep] ?? '';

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
  element('nitro-threshold').style.left = `${nitroThresholdPercent(p.nitroCapacity)}%`;
  const ending = p.nitroActive && p.nitroRemaining <= 1.2;
  hudNitroStatus.classList.toggle('ending', ending);
  hudNitroFill.parentElement?.classList.toggle('ending', ending);
  btnNitro.classList.toggle('ending', ending);
  hudNitroFill.style.width = `${pct.toFixed(1)}%`;
  hudNitroFill.classList.toggle('ready', ready);
  hudNitroFill.classList.toggle('active', p.nitroActive);

  hudNitroStatus.classList.toggle('ready', ready);
  hudNitroStatus.classList.toggle('active', p.nitroActive);
  hudNitroStatus.textContent = ending ? 'ENDING!' : p.nitroActive ? 'OVERDRIVE!' : ready ? 'READY' : 'CHARGE';

  btnNitro.classList.toggle('ready', ready);
  btnNitro.classList.toggle('active', p.nitroActive);
}

btnPlay.addEventListener('click', startRace);
btnRaceAgain.addEventListener('click', startRace);
btnMute.addEventListener('click', toggleMute);
btnTitleMute.addEventListener('click', toggleMute);
element('btn-garage').addEventListener('click', openGarage);
element('btn-garage-title').addEventListener('click', toTitle);
element('btn-pause-title').addEventListener('click', toTitle);
element('btn-pause').addEventListener('click', () => setPaused(true));
element('btn-resume').addEventListener('click', () => setPaused(false));
element('btn-restart').addEventListener('click', startRace);

window.addEventListener('keydown', e => {
  const phase = sim.getSnapshot().phase;
  if (e.code === 'Escape' || e.code === 'KeyP') {
    e.preventDefault();
    if (!e.repeat && (phase === 'playing' || phase === 'paused')) setPaused(phase === 'playing');
    return;
  }
  if (phase === 'playing') {
    if (['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Space'].includes(e.code)) e.preventDefault();
    audio.unlock();
    inputController.keys.add(e.code);
  }
  if (e.code === 'Enter' && !e.repeat && e.target === document.body && (phase === 'title' || phase === 'gameover')) startRace();
});
window.addEventListener('keyup', e => inputController.keys.delete(e.code));
function autoPause(): void {
  inputController.clear();
  if (sim.getSnapshot().phase === 'playing') setPaused(true);
  audio.setPaused(true);
}
window.addEventListener('blur', autoPause);
document.addEventListener('visibilitychange', () => { if (document.hidden) autoPause(); });
window.addEventListener('focus', () => {
  if (!document.hidden && sim.getSnapshot().phase !== 'paused') audio.setPaused(false);
});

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
  getSnapshot: () => structuredClone(sim.getSnapshot()),
  getSave: () => structuredClone(save),
};

// Main loop
let lastTime = performance.now();
function frame(now: number): void {
  const rawDt = Math.min(0.1, Math.max(0, (now - lastTime) / 1000));
  lastTime = now;

  const input = inputController.read();
  const events = sim.step(rawDt, input);
  const snap = sim.getSnapshot();

  if (tutorialStep < 3 && (snap.phase === 'playing' || events.length > 0)) {
    setTutorialStep(advanceTutorial(tutorialStep, snap.player.x - tutorialStartX, events));
  }

  if (events.length > 0) {
    handleSimEvents(events);
  }

  if (snap.phase === 'playing') {
    updateHud(snap);
  } else if (snap.phase === 'gameover' && lastPhase !== 'gameover') {
    showGameOver(snap);
  }
  lastPhase = snap.phase;

  audio.update(rawDt, snap.phase, snap.player.speed * 3.6, snap.player.drifting, snap.player.nitroActive);
  const visualDt = snap.phase === 'paused' ? 0 : snap.phase === 'crashing' ? rawDt * 0.15 : rawDt;
  sceneRenderer.render(snap, visualDt);
  speedLines.render(
    visualDt,
    snap.player.speed * 3.6,
    snap.player.nitroActive,
    snap.flashColor,
    snap.flashAlpha
  );

  requestAnimationFrame(frame);
}

requestAnimationFrame(frame);
