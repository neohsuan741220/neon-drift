import './style.css';
import { NeonAudioEngine } from './audio';
import { NeonSceneRenderer } from './render/scene';
import { SpeedLineOverlay } from './render/speedLines';
import { DrivingInput } from './input';
import { advanceTutorial, getTutorialCue, TUTORIAL_HINT_DELAY_SEC, type TutorialStep } from './onboarding';
import { crazySDK, type AdErrorCode } from './sdk/crazygames';
import { COMBO_DURATION, NeonDriftSim } from './sim/simulation';
import {
  NITRO_MIN_ACTIVATE,
  ZONE_PALETTES,
  type CarId,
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
const hudDanger = document.getElementById('hud-danger') as HTMLElement;
const hudCurve = document.getElementById('hud-curve') as HTMLElement;
const hudSectorEvent = document.getElementById('hud-sector-event') as HTMLElement;
const sectorBannerTitle = document.getElementById('sector-banner-title') as HTMLElement;
const sectorBannerSub = document.getElementById('sector-banner-sub') as HTMLElement;
const sectorBannerFill = document.getElementById('sector-banner-fill') as HTMLElement;
const calloutLayer = document.getElementById('callout-layer') as HTMLElement;

const countdownOverlay = document.getElementById('countdown-overlay') as HTMLElement;
const countdownNum = document.getElementById('countdown-num') as HTMLElement;

const titleBest = document.getElementById('title-best') as HTMLElement;
const btnPlay = document.getElementById('btn-play') as HTMLButtonElement;
const btnMute = document.getElementById('btn-mute') as HTMLButtonElement;
const btnTitleMute = document.getElementById('btn-title-mute') as HTMLButtonElement;
const btnPauseMute = document.getElementById('btn-pause-mute') as HTMLButtonElement;
const btnDrift = document.getElementById('btn-drift') as HTMLButtonElement;
const btnNitro = document.getElementById('btn-nitro') as HTMLButtonElement;
const btnRaceAgain = document.getElementById('btn-race-again') as HTMLButtonElement;
const rewardedActions = document.getElementById('rewarded-actions') as HTMLElement;
const btnReviveAd = document.getElementById('btn-revive-ad') as HTMLButtonElement;
const btnDoubleCoinsAd = document.getElementById('btn-double-coins-ad') as HTMLButtonElement;
const adStatusMsg = document.getElementById('ad-status-msg') as HTMLElement;
const adBlockingOverlay = document.getElementById('ad-blocking-overlay') as HTMLElement;

const goBank = document.getElementById('go-bank') as HTMLElement;
const goScore = document.getElementById('go-score') as HTMLElement;
const goBest = document.getElementById('go-best') as HTMLElement;
const goDist = document.getElementById('go-dist') as HTMLElement;
const goEarned = document.getElementById('go-earned') as HTMLElement;
const goHighlights = document.getElementById('go-highlights') as HTMLElement;
const goV4Stats = document.getElementById('go-v4-stats') as HTMLElement;
const upgradeGrid = document.getElementById('upgrade-grid') as HTMLElement;

let save: SaveData = loadSave();
const sim = new NeonDriftSim(save.upgrades, 20261228, save.selectedCar);
const sceneRenderer = new NeonSceneRenderer(webglCanvas);
const speedLines = new SpeedLineOverlay(fxCanvas);
const audio = new NeonAudioEngine(save.muted);

crazySDK.onPlatformMuteChange((muted) => {
  audio.setPlatformMute(muted);
  syncMuteButtons();
});
void crazySDK.init().then(() => {
  syncMuteButtons();
  updateRewardedButtons();
});

const inputController = new DrivingInput(
  webglCanvas,
  btnDrift,
  btnNitro,
  () => sim.getSnapshot().phase === 'playing' && resumeCountdown <= 0 && !adInProgress,
  () => audio.unlock(),
);

const pauseOverlay = element('pause-overlay');
const missionHud = element('mission-hud');
const onboarding = element('onboarding');
const btnSkipTutorial = element('btn-skip-tutorial') as HTMLButtonElement;

let tutorialStep: TutorialStep = 3;
let tutorialStartX = 0;
let tutorialStepElapsed = 0;
let resumeCountdown = 0;
let adInProgress = false;
let revivedThisRun = false;
let doubledCoinsThisRun = false;
let reviveAdFailedThisRun = false;
let doubleCoinsAdFailedThisRun = false;
let shopUsedSinceDeath = false;
let runCreditsBankedThisRun = 0;
let lastRunCreditsEarned = 0;
let runToken = 0;
let lastPhase = sim.getSnapshot().phase;

function setAdStatus(message: string): void {
  if (!message) {
    adStatusMsg.textContent = '';
    adStatusMsg.classList.add('hidden');
  } else {
    adStatusMsg.textContent = message;
    adStatusMsg.classList.remove('hidden');
  }
}

function setAdInProgress(active: boolean): void {
  adInProgress = active;
  adBlockingOverlay.classList.toggle('hidden', !active);
  if (active) {
    inputController.clear();
  }
  updateRewardedButtons();
}

function restoreAudioAfterAd(): void {
  if (!document.hidden) {
    audio.setExternalMute(false);
    if (sim.getSnapshot().phase !== 'paused') {
      audio.setPaused(false);
    }
  }
}

function formatAdErrorMessage(code?: AdErrorCode): string {
  if (code === 'adsDisabled') return 'Ads are disabled on this platform.';
  if (code === 'adblock') return 'Ad blocker detected — disable it to unlock bonus rewards.';
  if (code === 'timeout') return 'Ad timed out — please continue or try again next run.';
  return 'Ad unavailable right now — continue racing normally.';
}

function element(id: string): HTMLElement {
  const node = document.getElementById(id);
  if (!node) throw new Error(`Missing UI element: ${id}`);
  return node;
}

function setTutorialStep(step: TutorialStep): void {
  if (step !== tutorialStep) {
    tutorialStepElapsed = 0;
  }
  tutorialStep = step;
  if (step === 3 && !save.tutorialSeen) {
    save = { ...save, tutorialSeen: true };
    writeSave(save);
  }
  onboarding.classList.toggle('hidden', step === 3);
}

btnSkipTutorial.addEventListener('click', () => {
  setTutorialStep(advanceTutorial(tutorialStep, 0, [], true));
});

function startResumeCountdown(seconds = 0.9): void {
  resumeCountdown = seconds;
  countdownOverlay.classList.remove('hidden');
  countdownNum.textContent = String(Math.max(1, Math.ceil(seconds / 0.3)));
}

function setPaused(paused: boolean, withCountdown = true): void {
  if (adInProgress) return;
  if (paused) {
    resumeCountdown = 0;
    countdownOverlay.classList.add('hidden');
    sim.pause();
  } else {
    sim.resume();
  }
  const active = sim.getSnapshot().phase === 'paused';
  inputController.clear();
  audio.setPaused(active);
  pauseOverlay.classList.toggle('hidden', !active);
  if (active) {
    crazySDK.gameplayStop();
    element('btn-resume').focus();
  } else if (sim.getSnapshot().phase === 'playing') {
    crazySDK.gameplayStart();
    if (withCountdown) startResumeCountdown(0.9);
  }
}

function toTitle(): void {
  if (adInProgress) return;
  runToken++;
  resumeCountdown = 0;
  countdownOverlay.classList.add('hidden');
  inputController.clear();
  sim.setCar(save.selectedCar);
  sim.returnToTitle();
  audio.setPaused(false);
  crazySDK.gameplayStop();
  pauseOverlay.classList.add('hidden');
  gameoverOverlay.classList.add('hidden');
  hudEl.classList.add('hidden');
  titleOverlay.classList.remove('hidden');
  lastPhase = 'title';
  syncTitleBest();
}

function carSilhouetteSvg(id: CarId, hex: string): string {
  if (id === 'razor') {
    return `<svg class="car-preview-svg" viewBox="0 0 120 36" aria-hidden="true"><polygon points="8,27 28,12 78,10 112,20 108,28 14,28" fill="${hex}28" stroke="${hex}" stroke-width="2"/><polygon points="44,12 68,12 80,19 36,19" fill="${hex}66"/><circle cx="30" cy="28" r="5" fill="#0b0d20" stroke="${hex}" stroke-width="2"/><circle cx="92" cy="28" r="5" fill="#0b0d20" stroke="${hex}" stroke-width="2"/></svg>`;
  }
  if (id === 'titan') {
    return `<svg class="car-preview-svg" viewBox="0 0 120 36" aria-hidden="true"><polygon points="10,27 18,10 86,9 110,18 110,28 10,28" fill="${hex}28" stroke="${hex}" stroke-width="2.2"/><rect x="34" y="13" width="44" height="7" rx="2" fill="${hex}66"/><circle cx="30" cy="28" r="5.5" fill="#0b0d20" stroke="${hex}" stroke-width="2.2"/><circle cx="90" cy="28" r="5.5" fill="#0b0d20" stroke="${hex}" stroke-width="2.2"/></svg>`;
  }
  return `<svg class="car-preview-svg" viewBox="0 0 120 36" aria-hidden="true"><polygon points="10,27 32,13 76,12 110,21 106,28 12,28" fill="${hex}28" stroke="${hex}" stroke-width="2"/><polygon points="40,14 70,14 82,20 34,20" fill="${hex}66"/><circle cx="30" cy="28" r="5" fill="#0b0d20" stroke="${hex}" stroke-width="2"/><circle cx="90" cy="28" r="5" fill="#0b0d20" stroke="${hex}" stroke-width="2"/></svg>`;
}

function renderCars(): void {
  const grid = element('car-grid');
  grid.replaceChildren();
  for (const id of ['apex', 'razor', 'titan'] as const) {
    const car = CAR_PROFILES[id];
    const hex = `#${car.color.toString(16).padStart(6, '0')}`;
    const card = document.createElement('div');
    card.className = 'car-card';
    card.dataset.carId = id;
    card.style.setProperty('--car-color', hex);

    const previewWrap = document.createElement('div');
    previewWrap.innerHTML = carSilhouetteSvg(id, hex);

    const name = document.createElement('strong');
    name.textContent = car.name;
    const desc = document.createElement('p');
    desc.textContent = car.description;
    const button = document.createElement('button');
    button.className = 'upgrade-btn';
    const owned = save.unlockedCars.includes(id);
    button.textContent = save.selectedCar === id ? 'SELECTED' : owned ? 'SELECT' : `UNLOCK ₵ ${car.cost}`;
    button.disabled = save.selectedCar === id || (!owned && save.credits < car.cost);

    card.addEventListener('mouseenter', () => sim.setCar(id));
    card.addEventListener('mouseleave', () => sim.setCar(save.selectedCar));

    button.addEventListener('click', () => {
      if (adInProgress) return;
      const wasOwned = save.unlockedCars.includes(id);
      const prevSelected = save.selectedCar;
      save = selectCar(save, id);
      const unlockedNow = !wasOwned && save.unlockedCars.includes(id);
      if (unlockedNow) {
        crazySDK.happytime();
      }
      if (sim.getSnapshot().phase === 'gameover' && (unlockedNow || save.selectedCar !== prevSelected)) {
        shopUsedSinceDeath = true;
        updateRewardedButtons();
      }
      sim.setCar(save.selectedCar);
      goBank.textContent = `₵ ${save.credits.toLocaleString()}`;
      renderCars();
      renderUpgradeGrid();
      syncTitleBest();
    });
    card.append(previewWrap, name, desc, button);
    grid.append(card);
  }
}

function openGarage(): void {
  if (adInProgress) return;
  crazySDK.gameplayStop(true);
  setAdStatus('');
  titleOverlay.classList.add('hidden');
  element('garage-kicker').textContent = 'BUILD YOUR NEXT RUN';
  element('run-summary').classList.add('hidden');
  goHighlights.classList.add('hidden');
  goV4Stats.classList.add('hidden');
  rewardedActions.classList.add('hidden');
  element('death-cause').textContent = '';
  element('garage-missions').textContent = 'Three fresh missions await on your next run.';
  goBank.textContent = `₵ ${save.credits.toLocaleString()}`;
  renderCars();
  renderUpgradeGrid();
  gameoverOverlay.classList.remove('hidden');
}

function syncMuteButtons(): void {
  const platformMuted = audio.isPlatformMuted();
  const label = platformMuted ? 'MUTED (SITE)' : save.muted ? 'AUDIO OFF' : 'AUDIO ON';
  btnMute.textContent = label;
  btnTitleMute.textContent = label;
  btnPauseMute.textContent = label;
  btnMute.disabled = platformMuted;
  btnTitleMute.disabled = platformMuted;
  btnPauseMute.disabled = platformMuted;
}

function toggleMute(): void {
  if (audio.isPlatformMuted()) return;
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
  while (calloutLayer.children.length > 2) {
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
        if (adInProgress) return;
        audio.unlock();
        const res = purchaseUpgrade(save, spec.key);
        if (res.purchased) {
          save = res.save;
          sim.setUpgrades(save.upgrades);
          if (sim.getSnapshot().phase === 'gameover') {
            shopUsedSinceDeath = true;
            updateRewardedButtons();
          }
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

function updateRewardedButtons(): void {
  const isGameOver = sim.getSnapshot().phase === 'gameover';
  const capability = crazySDK.getAdCapability();
  const adsReady = isGameOver && crazySDK.areAdsAvailable();

  if (!isGameOver || !crazySDK.isAvailable() || capability === 'disabled_session') {
    btnReviveAd.classList.add('hidden');
    btnDoubleCoinsAd.classList.add('hidden');
    rewardedActions.classList.add('hidden');
    if (capability === 'disabled_session' && isGameOver) {
      setAdStatus('');
    }
    return;
  }

  if (capability === 'adblock') {
    btnReviveAd.classList.add('hidden');
    btnDoubleCoinsAd.classList.add('hidden');
    rewardedActions.classList.add('hidden');
    setAdStatus('Ad blocker detected — disable it to unlock bonus rewards.');
    return;
  }

  const canRevive = adsReady && !revivedThisRun && !shopUsedSinceDeath && !doubledCoinsThisRun && !reviveAdFailedThisRun;
  const canDouble = adsReady && !doubledCoinsThisRun && !doubleCoinsAdFailedThisRun && lastRunCreditsEarned > 0;
  btnReviveAd.classList.toggle('hidden', !canRevive);
  btnReviveAd.disabled = adInProgress || !canRevive;
  btnDoubleCoinsAd.classList.toggle('hidden', !canDouble);
  btnDoubleCoinsAd.disabled = adInProgress || !canDouble;
  rewardedActions.classList.toggle('hidden', !canRevive && !canDouble);
}

function showGameOver(snap: SimSnapshot): void {
  crazySDK.gameplayStop(true);
  const prevBest = save.bestScore;
  const deltaCredits = Math.max(0, snap.stats.creditsEarned - runCreditsBankedThisRun);
  runCreditsBankedThisRun += deltaCredits;
  lastRunCreditsEarned = snap.stats.creditsEarned;
  shopUsedSinceDeath = false;
  setAdStatus('');
  save = applyRunResult(save, snap.stats.score, snap.stats.distance, deltaCredits);
  if (save.bestScore > prevBest && prevBest > 0) {
    crazySDK.happytime();
  }
  syncTitleBest();

  goBank.textContent = `₵ ${save.credits.toLocaleString()}`;
  goScore.textContent = Math.floor(snap.stats.score).toLocaleString();
  goBest.textContent = save.bestScore.toLocaleString();
  goDist.textContent = `${Math.floor(snap.stats.distance).toLocaleString()} m`;
  goEarned.textContent = `+₵ ${snap.stats.creditsEarned.toLocaleString()}`;
  goHighlights.textContent = `Near Misses: ${snap.stats.nearMisses} · Smashes: ${snap.stats.smashes} · Max Combo: x${snap.stats.maxCombo}`;
  goV4Stats.replaceChildren(
    ...([
      ['Apex Drifts', snap.stats.apexDrifts],
      ['Overflies', snap.stats.overflies],
      ['Sectors Cleared', snap.stats.sectorEventsSurvived],
    ] as const).map(([label, value]) => {
      const pill = document.createElement('span');
      pill.className = 'v4-stat-pill';
      const v = document.createElement('b');
      v.textContent = String(value);
      pill.append(v, document.createTextNode(` ${label}`));
      return pill;
    }),
  );
  goV4Stats.classList.remove('hidden');

  element('garage-kicker').textContent = 'RUN COMPLETE';
  element('run-summary').classList.remove('hidden');
  goHighlights.classList.remove('hidden');
  element('death-cause').textContent = snap.deathCause ?? '';
  element('garage-missions').textContent = snap.missions
    .map((m) => `${m.completed ? '✓' : '○'} ${m.label}: ${Math.floor(m.progress)}/${m.target} · ${m.completed ? '+' : 'reward '}₵${m.reward}`)
    .join(' • ');
  updateRewardedButtons();
  renderCars();
  renderUpgradeGrid();
  hudEl.classList.add('hidden');
  gameoverOverlay.classList.remove('hidden');
}

/** Fresh, non-deterministic seed per run (explicit seeds stay deterministic in tests). */
function createRunSeed(runsStarted: number): number {
  const entropy = (Date.now() ^ Math.floor(Math.random() * 0xffffffff)) >>> 0;
  return (entropy ^ Math.imul(runsStarted + 1, 2654435761)) >>> 0;
}

function beginRunNow(): void {
  runToken++;
  inputController.clear();
  resumeCountdown = 0;
  countdownOverlay.classList.add('hidden');
  revivedThisRun = false;
  doubledCoinsThisRun = false;
  reviveAdFailedThisRun = false;
  doubleCoinsAdFailedThisRun = false;
  shopUsedSinceDeath = false;
  runCreditsBankedThisRun = 0;
  lastRunCreditsEarned = 0;
  setAdStatus('');
  audio.setExternalMute(false);
  audio.setPaused(false);
  audio.unlock();
  pauseOverlay.classList.add('hidden');
  tutorialStep = save.tutorialSeen ? 3 : 0;
  tutorialStepElapsed = 0;
  calloutLayer.innerHTML = '';
  missionHud.dataset.key = '';
  sim.setUpgrades(save.upgrades);
  sim.setCar(save.selectedCar);
  sim.startRun(createRunSeed(save.runsStarted), save.runsStarted);
  const freshSnap = sim.getSnapshot();
  tutorialStartX = freshSnap.player.x;
  save = { ...save, runsStarted: save.runsStarted + 1 };
  writeSave(save);
  lastPhase = 'playing';
  titleOverlay.classList.add('hidden');
  gameoverOverlay.classList.add('hidden');
  hudEl.classList.remove('hidden');
  updateHud(freshSnap);
  crazySDK.gameplayStart();
}

function startRace(): void {
  if (adInProgress) return;
  const nextRunNumber = save.runsStarted + 1;
  const check = crazySDK.canRequestMidgameAd(nextRunNumber);
  if (!check.allowed) {
    beginRunNow();
    return;
  }

  setAdInProgress(true);
  crazySDK.gameplayStop(true);
  void crazySDK
    .requestMidgameAd(nextRunNumber, {
      onAdStarted: () => {
        audio.setExternalMute(true);
        audio.setPaused(true);
      },
      onAdFinished: () => {
        restoreAudioAfterAd();
      },
      onAdError: () => {
        restoreAudioAfterAd();
      },
    })
    .finally(() => {
      setAdInProgress(false);
      beginRunNow();
    });
}

btnReviveAd.addEventListener('click', () => {
  if (adInProgress || revivedThisRun || shopUsedSinceDeath || doubledCoinsThisRun || !crazySDK.areAdsAvailable()) return;
  const activeRunToken = runToken;
  setAdStatus('');
  setAdInProgress(true);
  crazySDK.gameplayStop(true);
  void crazySDK
    .requestRewardedAd({
      onAdStarted: () => {
        audio.setExternalMute(true);
        audio.setPaused(true);
      },
      onAdFinished: () => {
        restoreAudioAfterAd();
        if (activeRunToken !== runToken) return;
        if (sim.revive()) {
          revivedThisRun = true;
          // Credits earned before death remain tracked in runCreditsBankedThisRun;
          // final Game Over will bank only the incremental delta earned after revive.
          gameoverOverlay.classList.add('hidden');
          hudEl.classList.remove('hidden');
          lastPhase = 'playing';
          crazySDK.gameplayStart();
          startResumeCountdown(0.9);
          pushCallout('REVIVED! SHIELD RESTORED', 'smash');
        }
      },
      onAdError: (_err, code) => {
        restoreAudioAfterAd();
        if (activeRunToken !== runToken) return;
        reviveAdFailedThisRun = true;
        setAdStatus(formatAdErrorMessage(code));
      },
    })
    .finally(() => {
      setAdInProgress(false);
    });
});

btnDoubleCoinsAd.addEventListener('click', () => {
  if (adInProgress || doubledCoinsThisRun || lastRunCreditsEarned <= 0 || !crazySDK.areAdsAvailable()) return;
  const activeRunToken = runToken;
  setAdStatus('');
  setAdInProgress(true);
  crazySDK.gameplayStop(true);
  void crazySDK
    .requestRewardedAd({
      onAdStarted: () => {
        audio.setExternalMute(true);
        audio.setPaused(true);
      },
      onAdFinished: () => {
        restoreAudioAfterAd();
        if (activeRunToken !== runToken) return;
        doubledCoinsThisRun = true;
        save = { ...save, credits: save.credits + lastRunCreditsEarned };
        writeSave(save);
        goBank.textContent = `₵ ${save.credits.toLocaleString()}`;
        goEarned.textContent = `+₵ ${(lastRunCreditsEarned * 2).toLocaleString()} (2×)`;
        crazySDK.happytime();
        renderCars();
        renderUpgradeGrid();
        syncTitleBest();
      },
      onAdError: (_err, code) => {
        restoreAudioAfterAd();
        if (activeRunToken !== runToken) return;
        doubleCoinsAdFailedThisRun = true;
        setAdStatus(formatAdErrorMessage(code));
      },
    })
    .finally(() => {
      setAdInProgress(false);
    });
});

function handleSimEvents(events: readonly SimEvent[], playerX: number): void {
  audio.handleEvents(events, playerX);
  for (const ev of events) {
    if (ev.type === 'nearMiss') {
      pushCallout(`${ev.tier}! +${ev.points}`, 'default');
    } else if (ev.type === 'nitroWarning') {
      pushCallout('NITRO ENDING — FIND A GAP!', 'danger');
    } else if (ev.type === 'driftRelease') {
      pushCallout(ev.nitro > 0 ? `CLEAN DRIFT! +${Math.round(ev.nitro)} NITRO` : 'CLEAN DRIFT! COMBO +1');
    } else if (ev.type === 'missionComplete') {
      crazySDK.happytime();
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
    } else if (ev.type === 'apexDrift') {
      pushCallout(`APEX DRIFT! +${ev.points}`, 'smash');
    } else if (ev.type === 'rampLaunch') {
      pushCallout('AIRTIME!', 'default');
    } else if (ev.type === 'overfly') {
      pushCallout(`OVERFLY! +${ev.points}`, 'smash');
    } else if (ev.type === 'landingBoost') {
      pushCallout(`CLEAN LANDING! +${ev.points}`, 'default');
    } else if (ev.type === 'gateBreach') {
      pushCallout(`GATE BREACH! +${ev.points}`, 'smash');
    } else if (ev.type === 'sectorEventStart') {
      // The sector banner already announces the event; a duplicate callout only stacks text.
    } else if (ev.type === 'sectorEventComplete') {
      crazySDK.happytime();
      pushCallout(`SECTOR CLEARED! +${ev.bonus}`, 'smash');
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

  element('combo-decay').style.width = `${(snap.comboTimer / COMBO_DURATION) * 100}%`;
  const missionKey = snap.missions
    .map((m) => `${m.kind}:${m.target}:${m.completed ? 1 : 0}:${Math.floor(m.progress)}`)
    .join('|');
  if (missionHud.dataset.key !== missionKey) {
    missionHud.dataset.key = missionKey;
    missionHud.replaceChildren(
      ...snap.missions.map((m) => {
        const pill = document.createElement('span');
        pill.className = `mission-pill${m.completed ? ' done' : ''}`;
        pill.textContent = `${m.completed ? '✓' : '○'} ${m.label} ${Math.floor(m.progress)}/${m.target}`;
        return pill;
      }),
    );
  }

  onboarding.classList.toggle('hidden', tutorialStep === 3);
  if (tutorialStep < 3) {
    element('onboarding-cue').textContent = getTutorialCue(tutorialStep, tutorialStepElapsed);
    const stuck = tutorialStepElapsed >= TUTORIAL_HINT_DELAY_SEC;
    btnSkipTutorial.classList.toggle('skip-highlight', stuck);
    btnSkipTutorial.textContent = stuck ? 'SKIP TUTORIAL' : 'SKIP';
  }

  // Zero-shield danger warning
  hudDanger.classList.toggle('hidden', p.shields > 0);

  // Upcoming curve indicator & Apex Drift callout state
  const curveDir = snap.upcomingCurve !== 0
    ? snap.upcomingCurve
    : Math.abs(snap.curvature) >= 0.48
      ? (snap.curvature > 0 ? 1 : -1)
      : 0;
  hudCurve.classList.toggle('hidden', curveDir === 0);
  hudCurve.classList.toggle('apex-active', p.apexDrifting);
  if (curveDir !== 0) {
    hudCurve.textContent = p.apexDrifting
      ? (curveDir < 0 ? '◄ APEX DRIFT +50% NITRO' : 'APEX DRIFT +50% NITRO ►')
      : (curveDir < 0 ? '◄ LEFT CURVE' : 'RIGHT CURVE ►');
  }

  // Sector Event top banner
  if (snap.sectorEvent) {
    hudSectorEvent.classList.remove('hidden');
    hudSectorEvent.classList.toggle('apex', snap.sectorEvent.kind === 'apex_rush');
    sectorBannerTitle.textContent = `SECTOR EVENT · ${snap.sectorEvent.title}`;
    sectorBannerSub.textContent = snap.sectorEvent.subtitle;
    const remPct = Math.max(0, Math.min(100, (snap.sectorEvent.remaining / snap.sectorEvent.duration) * 100));
    sectorBannerFill.style.width = `${remPct.toFixed(1)}%`;
  } else {
    hudSectorEvent.classList.add('hidden');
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
btnPauseMute.addEventListener('click', toggleMute);
element('btn-garage').addEventListener('click', openGarage);
element('btn-garage-title').addEventListener('click', toTitle);
element('btn-pause-title').addEventListener('click', toTitle);
element('btn-pause').addEventListener('click', () => setPaused(true));
element('btn-resume').addEventListener('click', () => setPaused(false, true));
element('btn-restart').addEventListener('click', startRace);

window.addEventListener('keydown', (e) => {
  if (adInProgress) {
    e.preventDefault();
    return;
  }
  const phase = sim.getSnapshot().phase;
  if (e.code === 'Escape' || e.code === 'KeyP') {
    e.preventDefault();
    if (!e.repeat && (phase === 'playing' || phase === 'paused')) setPaused(phase === 'playing', true);
    return;
  }
  if (phase === 'playing' && resumeCountdown <= 0 && !adInProgress) {
    if (['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Space'].includes(e.code)) e.preventDefault();
    audio.unlock();
    inputController.keys.add(e.code);
  }
  if (e.code === 'Enter' && !e.repeat && e.target === document.body && (phase === 'title' || phase === 'gameover')) {
    startRace();
  }
});
window.addEventListener('keyup', (e) => inputController.keys.delete(e.code));

function autoPause(): void {
  if (sim.getSnapshot().phase === 'playing') setPaused(true);
  audio.setExternalMute(true);
  audio.setPaused(true);
}
window.addEventListener('blur', autoPause);
document.addEventListener('visibilitychange', () => {
  if (document.hidden) {
    autoPause();
  } else if (!adInProgress) {
    audio.setExternalMute(false);
    if (sim.getSnapshot().phase !== 'paused') audio.setPaused(false);
  }
});
window.addEventListener('focus', () => {
  if (!document.hidden && !adInProgress) {
    audio.setExternalMute(false);
    if (sim.getSnapshot().phase !== 'paused') audio.setPaused(false);
  }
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
  getSdkStatus: () => ({
    available: crazySDK.isAvailable(),
    adsAvailable: crazySDK.areAdsAvailable(),
    adCapability: crazySDK.getAdCapability(),
    platformMuted: crazySDK.isPlatformMuted(),
    gameplayActive: crazySDK.isGameplayActive(),
    gameplayReportedActive: crazySDK.isGameplayReportedActive(),
    adInProgress,
  }),
  stageDemoView: (mode: 'curve' | 'jump' | 'laser') => {
    sim.stageDemoView(mode);
    setTutorialStep(3);
    titleOverlay.classList.add('hidden');
    gameoverOverlay.classList.add('hidden');
    pauseOverlay.classList.add('hidden');
    hudEl.classList.remove('hidden');
    const snap = sim.getSnapshot();
    updateHud(snap);
    sceneRenderer.render(snap, 0.016);
    sim.pause();
  },
};

// Main loop
let lastTime = performance.now();
function frame(now: number): void {
  const rawDt = Math.min(0.1, Math.max(0, (now - lastTime) / 1000));
  lastTime = now;

  let simDt = rawDt;
  if (resumeCountdown > 0) {
    resumeCountdown = Math.max(0, resumeCountdown - rawDt);
    simDt = 0;
    if (resumeCountdown > 0) {
      countdownNum.textContent = String(Math.max(1, Math.ceil(resumeCountdown / 0.3)));
    } else {
      countdownOverlay.classList.add('hidden');
    }
  } else if (adInProgress) {
    simDt = 0;
  }

  const input = simDt > 0 ? inputController.read() : { steer: 0, drift: false, nitro: false };
  const events = sim.step(simDt, input);
  const snap = sim.getSnapshot();

  if (tutorialStep < 3 && snap.phase === 'playing' && simDt > 0) {
    const prevStep = tutorialStep;
    setTutorialStep(advanceTutorial(tutorialStep, snap.player.x - tutorialStartX, events));
    if (tutorialStep === prevStep) {
      tutorialStepElapsed += simDt;
    }
  }

  if (events.length > 0) {
    handleSimEvents(events, snap.player.x);
  }

  if (snap.phase === 'playing') {
    updateHud(snap);
  } else if (snap.phase === 'gameover' && lastPhase !== 'gameover') {
    showGameOver(snap);
  }
  lastPhase = snap.phase;

  audio.update(simDt, snap.phase, snap.player.speed * 3.6, snap.player.drifting, snap.player.nitroActive);
  const visualDt = snap.phase === 'paused' || simDt === 0 ? 0 : snap.phase === 'crashing' ? rawDt * 0.15 : rawDt;
  sceneRenderer.render(snap, visualDt);
  speedLines.render(
    visualDt,
    snap.player.speed * 3.6,
    snap.player.nitroActive,
    snap.flashColor,
    snap.flashAlpha,
  );

  requestAnimationFrame(frame);
}

requestAnimationFrame(frame);
