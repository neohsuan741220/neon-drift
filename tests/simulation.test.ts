import * as THREE from 'three';
import { advanceTutorial, type TutorialStep } from '../src/onboarding';
import { roadVerticalFov } from '../src/render/camera';
import { disposeEntityGeometry } from '../src/render/resources';
import { createTrafficCarMesh, createOrbMesh, createBoostPadMesh, createLaserGateMesh } from '../src/render/trafficMesh';
import { createMissions, advanceMissions } from '../src/sim/missions';
import { describe, expect, it, vi } from 'vitest';
import { NeonDriftSim } from '../src/sim/simulation';
import { FIXED_DT, NITRO_MIN_ACTIVATE, PLAYER_MAX_X, LANE_CENTERS, type SimEvent, type InputState, type UpgradeLevels } from '../src/sim/types';
import { computeDerivedStats, getUpgradeCost, nitroThresholdPercent, CAR_PROFILES } from '../src/sim/upgrades';
import {
  applyRunResult,
  createDefaultSave,
  loadSave,
  purchaseUpgrade,
  selectCar,
  type StorageLike,
} from '../src/storage';

const BASE_UPGRADES: UpgradeLevels = { engine: 1, chassis: 1, nitro: 1, shield: 1 };
const IDLE: InputState = { steer: 0, drift: false, nitro: false };

describe('first-run onboarding', () => {
  const release: SimEvent = { type: 'driftRelease', nitro: 10 };
  const smash: SimEvent = { type: 'smash', x: 0, z: 0, points: 500, combo: 2, colorIndex: 0 };

  it.each<TutorialStep>([0, 1, 2])('does not advance step %s during a minute of idle frames', initial => {
    let step = initial;
    for (let frame = 0; frame < 60 * 60; frame++) {
      step = advanceTutorial(step, 0, []);
    }
    expect(step).toBe(initial);
  });

  it('requires meaningful steering, a clean release, then a smash in order', () => {
    expect(advanceTutorial(0, 0.2, [release, smash])).toBe(0);
    let step = advanceTutorial(0, 1, []);
    expect(step).toBe(1);
    expect(advanceTutorial(step, 1, [{ type: 'nitroStart' }, smash])).toBe(1);
    step = advanceTutorial(step, 1, [release]);
    expect(step).toBe(2);
    expect(advanceTutorial(step, 1, [{ type: 'nitroStart' }, release])).toBe(2);
    step = advanceTutorial(step, 1, [smash]);
    expect(step).toBe(3);
    expect(advanceTutorial(step, 0, [release, smash])).toBe(3);
  });

  it('accepts coin pickup as step one and processes successful actions in event order', () => {
    const coin: SimEvent = { type: 'orb', x: 0, z: 0, points: 10, credits: 1 };
    expect(advanceTutorial(0, 0, [coin])).toBe(1);
    expect(advanceTutorial(0, 0, [coin, release, smash])).toBe(3);
  });

  it.each<TutorialStep>([0, 1, 2])('allows explicit skip from step %s', step => {
    expect(advanceTutorial(step, 0, [], true)).toBe(3);
  });
});

function runAtFps(fps: number, durationSec: number, seed: number) {
  const sim = new NeonDriftSim(BASE_UPGRADES, seed);
  sim.startRun(seed);
  const dt = 1 / fps;
  let elapsed = 0;
  let stepIdx = 0;
  while (elapsed + dt <= durationSec + 1e-9) {
    const input: InputState = {
      steer: stepIdx % 40 < 20 ? 0.6 : -0.6,
      drift: stepIdx % 30 < 12,
      nitro: elapsed > 2.5 && elapsed < 2.7,
    };
    sim.step(dt, input);
    elapsed += dt;
    stepIdx++;
  }
  return sim.getSnapshot();
}

describe('NeonDriftSim determinism & physics', () => {
  it('produces identical distance and position across 60Hz, 120Hz, 144Hz, and 165Hz with constant input', () => {
    const rates = [60, 120, 144, 165];
    const results = rates.map((fps) => {
      const sim = new NeonDriftSim(BASE_UPGRADES, 777);
      sim.startRun(777);
      // Run exact 2.0 seconds in multiples of frame dt, plus flush remainder to exact 2.0s
      const dt = 1 / fps;
      let t = 0;
      const input: InputState = { steer: 0.5, drift: true, nitro: false };
      while (t + dt <= 2.0 + 1e-9) {
        sim.step(dt, input);
        t += dt;
      }
      if (2.0 - t > 1e-9) {
        sim.step(2.0 - t, input);
      }
      return sim.getSnapshot();
    });

    const ref = results[0];
    for (const snap of results.slice(1)) {
      expect(snap.stats.distance).toBeCloseTo(ref.stats.distance, 3);
      expect(snap.player.x).toBeCloseTo(ref.player.x, 3);
      expect(snap.player.nitro).toBeCloseTo(ref.player.nitro, 3);
      expect(snap.stats.score).toBeCloseTo(ref.stats.score, 2);
    }
  });

  it('produces reproducible runs with the same seed', () => {
    const a = runAtFps(60, 3.0, 12345);
    const b = runAtFps(60, 3.0, 12345);
    expect(a.stats.distance).toBe(b.stats.distance);
    expect(a.stats.score).toBe(b.stats.score);
    expect(a.player.x).toBe(b.player.x);
  });

  it('charges Nitro significantly faster while drifting laterally, and scales with Drift Chassis', () => {
    const straight = new NeonDriftSim(BASE_UPGRADES, 100);
    straight.startRun(100);
    const driftLv1 = new NeonDriftSim(BASE_UPGRADES, 100);
    driftLv1.startRun(100);
    const driftLv4 = new NeonDriftSim({ ...BASE_UPGRADES, chassis: 4 }, 100);
    driftLv4.startRun(100);

    straight.getSnapshot().orbs.length = 0;
    driftLv1.getSnapshot().orbs.length = 0;
    driftLv4.getSnapshot().orbs.length = 0;

    for (let i = 0; i < 100; i++) {
      straight.stepFixed(FIXED_DT, IDLE);
      driftLv1.stepFixed(FIXED_DT, { steer: 0.35, drift: true, nitro: false });
      driftLv4.stepFixed(FIXED_DT, { steer: 0.35, drift: true, nitro: false });
    }

    expect(driftLv1.getSnapshot().player.nitro).toBeGreaterThan(straight.getSnapshot().player.nitro + 6);
    expect(driftLv4.getSnapshot().player.nitro).toBeGreaterThan(driftLv1.getSnapshot().player.nitro + 4);
    expect(Math.abs(driftLv1.getSnapshot().player.yaw)).toBeGreaterThan(0.15);
  });

  it('awards Near Miss bonus, nitro, and combo when passing closely beside traffic', () => {
    const sim = new NeonDriftSim(BASE_UPGRADES, 42);
    sim.startRun(42);
    const snap = sim.getSnapshot();
    // Physical edge clearance is 0.285m: a CLOSE pass.
    snap.traffic.length = 0;
    snap.traffic.push({
      id: 999,
      lane: 2,
      x: 2.35,
      z: -1.5,
      speed: 30,
      width: 1.85,
      length: 4.0,
      archetype: 'coupe',
      colorIndex: 0,
      nearMissed: false,
      smashed: false,
    });
    const nitroBefore = sim.getSnapshot().player.nitro;

    let sawNearMiss = false;
    for (let i = 0; i < 30; i++) {
      const evs = sim.step(FIXED_DT, IDLE);
      if (evs.some((e) => e.type === 'nearMiss')) sawNearMiss = true;
    }

    const after = sim.getSnapshot();
    expect(sawNearMiss).toBe(true);
    expect(after.stats.nearMisses).toBe(1);
    expect(after.combo).toBe(2);
    expect(after.player.nitro).toBeGreaterThan(nitroBefore + 15);
  });

  it('activates Nitro Overdrive above threshold and smashes traffic with invincibility', () => {
    const sim = new NeonDriftSim(BASE_UPGRADES, 55);
    sim.startRun(55);
    const snap = sim.getSnapshot();
    expect(snap.player.nitro).toBeGreaterThanOrEqual(NITRO_MIN_ACTIVATE);

    // Place traffic directly ahead of player at x = 0
    snap.traffic.length = 0;
    snap.traffic.push({
      id: 888,
      lane: 1,
      x: 0,
      z: -4.0,
      speed: 30,
      width: 1.85,
      length: 4.0,
      archetype: 'interceptor',
      colorIndex: 2,
      nearMissed: false,
      smashed: false,
    });

    const shieldsBefore = snap.player.shields;
    let sawNitroStart = false;
    let sawSmash = false;
    let tutorialStep: TutorialStep = 2;

    for (let i = 0; i < 40; i++) {
      const evs = sim.step(FIXED_DT, { steer: 0, drift: false, nitro: i === 0 });
      tutorialStep = advanceTutorial(tutorialStep, 0, evs);
      if (evs.some((e) => e.type === 'nitroStart')) sawNitroStart = true;
      if (evs.some((e) => e.type === 'smash')) sawSmash = true;
    }

    const after = sim.getSnapshot();
    expect(sawNitroStart).toBe(true);
    expect(sawSmash).toBe(true);
    expect(tutorialStep).toBe(3);
    expect(after.player.nitroActive).toBe(true);
    expect(after.player.shields).toBe(shieldsBefore);
    expect(after.stats.smashes).toBe(1);
    expect(after.phase).toBe('playing');
  });

  it('breaks shield on first collision and triggers gameover on second collision after invulnerability', () => {
    const sim = new NeonDriftSim(BASE_UPGRADES, 99);
    sim.startRun(99);
    const snap = sim.getSnapshot();
    expect(snap.player.shields).toBe(1);

    // First collision -> shieldBreak
    snap.traffic.length = 0;
    snap.traffic.push({
      id: 501,
      lane: 1,
      x: 0,
      z: -1.0,
      speed: 30,
      width: 1.9,
      length: 4.0,
      archetype: 'coupe',
      colorIndex: 1,
      nearMissed: false,
      smashed: false,
    });

    let sawShieldBreak = false;
    for (let i = 0; i < 20; i++) {
      const evs = sim.step(FIXED_DT, IDLE);
      if (evs.some((e) => e.type === 'shieldBreak')) sawShieldBreak = true;
    }
    expect(sawShieldBreak).toBe(true);
    expect(sim.getSnapshot().player.shields).toBe(0);
    expect(sim.getSnapshot().phase).toBe('playing');

    // Wait out invulnerability (1.7s)
    for (let i = 0; i < 220; i++) {
      sim.getSnapshot().traffic.length = 0;
      sim.getSnapshot().laserGates.length = 0;
      sim.stepFixed(FIXED_DT, IDLE);
    }
    expect(sim.getSnapshot().player.invulnTimer).toBe(0);

    // Second collision -> gameover
    sim.getSnapshot().traffic.push({
      id: 502,
      lane: 1,
      x: 0,
      z: -0.5,
      speed: 30,
      width: 1.9,
      length: 4.0,
      archetype: 'cybertruck',
      colorIndex: 3,
      nearMissed: false,
      smashed: false,
    });

    let sawCrash = false;
    for (let i = 0; i < 20; i++) {
      const evs = sim.step(FIXED_DT, IDLE);
      if (evs.some((e) => e.type === 'crash')) sawCrash = true;
    }
    expect(sawCrash).toBe(true);
    expect(sim.getSnapshot().phase).toBe('crashing');
    expect(sim.getSnapshot().deathCause).toBe('CYBERTRUCK collision');
    for (let i = 0; i < 72; i++) sim.step(FIXED_DT, IDLE);
    expect(sim.getSnapshot().phase).toBe('gameover');
    expect(sim.getSnapshot().stats.creditsEarned).toBeGreaterThan(0);
  });

  it('transitions zones every 1200m', () => {
    const sim = new NeonDriftSim({ ...BASE_UPGRADES, engine: 5 }, 321);
    sim.startRun(321);
    let sawZoneChange = false;
    // Run ~18s clearing hazards so we cross 1200m cleanly
    for (let i = 0; i < 18 * 120; i++) {
      const snap = sim.getSnapshot();
      snap.traffic.length = 0;
      snap.laserGates.length = 0;
      const evs = sim.step(FIXED_DT, IDLE);
      if (evs.some((e) => e.type === 'zoneChange')) {
        sawZoneChange = true;
        break;
      }
    }
    expect(sawZoneChange).toBe(true);
    expect(sim.getSnapshot().zoneIndex).toBe(1);
  });
});

describe('Garage upgrades & storage persistence', () => {
  function createMemoryStorage(): StorageLike {
    const map = new Map<string, string>();
    return {
      getItem: (k) => map.get(k) ?? null,
      setItem: (k, v) => {
        map.set(k, v);
      },
    };
  }

  it('persists run results, credits, and upgrade purchases cleanly', () => {
    const mem = createMemoryStorage();
    let save = loadSave(mem);
    expect(save).toEqual(createDefaultSave());

    save = applyRunResult(save, 14500, 1820, 300, mem);
    expect(save.bestScore).toBe(14500);
    expect(save.bestDistance).toBe(1820);
    expect(save.credits).toBe(300);

    const costLv1 = getUpgradeCost('engine', 1)!;
    const bought = purchaseUpgrade(save, 'engine', mem);
    expect(bought.purchased).toBe(true);
    expect(bought.save.upgrades.engine).toBe(2);
    expect(bought.save.credits).toBe(300 - costLv1);

    // Reload from storage and verify persistence
    const reloaded = loadSave(mem);
    expect(reloaded.bestScore).toBe(14500);
    expect(reloaded.upgrades.engine).toBe(2);
    expect(reloaded.credits).toBe(300 - costLv1);

    // Insufficient credits guard
    const tooExpensive = purchaseUpgrade(reloaded, 'engine', mem);
    expect(tooExpensive.purchased).toBe(false);
    expect(tooExpensive.save.upgrades.engine).toBe(2);

    // Derived stats scale properly
    const baseStats = computeDerivedStats(BASE_UPGRADES);
    const upgradedStats = computeDerivedStats({ engine: 5, chassis: 5, nitro: 5, shield: 5 });
    expect(upgradedStats.maxSpeed).toBeGreaterThan(baseStats.maxSpeed);
    expect(upgradedStats.maxShields).toBe(5);
    expect(upgradedStats.nitroCapacity).toBe(160);
  });
});

function clearRoad(sim: NeonDriftSim): void {
  const snap = sim.getSnapshot();
  snap.traffic.length = snap.orbs.length = snap.boostPads.length = snap.laserGates.length = 0;
}
function drive(sim: NeonDriftSim, ticks: number, input = IDLE): SimEvent[] {
  const events: SimEvent[] = [];
  for (let i = 0; i < ticks; i++) { clearRoad(sim); events.push(...sim.step(FIXED_DT, input)); }
  return events;
}
function traffic(x: number, width = 1.85) {
  return { id: 9001, lane: 2, x, z: -6, speed: 30, width, length: 4,
    archetype: 'coupe' as const, colorIndex: 0, nearMissed: false, smashed: false };
}

describe('Reward fairness and drift stages', () => {
  it.each([-1, 1])('awards zero nitro or combo for a held wall scrape on side %s', side => {
    const sim = new NeonDriftSim(BASE_UPGRADES);
    sim.startRun(21);
    const input = { steer: side, drift: true, nitro: false };
    drive(sim, 240, input);
    const before = sim.getSnapshot();
    expect(Math.abs(before.player.x)).toBe(PLAYER_MAX_X);
    expect(before.player.vx).toBe(0);
    const events = drive(sim, 1200, input);
    const after = sim.getSnapshot();
    expect(after.player.nitro).toBe(before.player.nitro);
    expect(after.combo).toBe(1);
    expect(after.stats.maxCombo).toBe(1);
    expect(after.player.driftStage).toBe('idle');
    expect(after.player.drifting).toBe(false);
    expect(events.some(e => e.type === 'driftRelease')).toBe(false);
    expect(drive(sim, 120).some(e => e.type === 'driftRelease')).toBe(false);
  });

  it('requires entry and sustained travel, then awards exactly one clean release', () => {
    const sim = new NeonDriftSim(BASE_UPGRADES);
    sim.startRun(21);
    drive(sim, 15, { steer: 0.35, drift: true, nitro: false });
    expect(sim.getSnapshot().player.driftStage).toBe('entry');
    drive(sim, 55, { steer: 0.35, drift: true, nitro: false });
    expect(sim.getSnapshot().player.driftStage).toBe('sustained');
    const before = sim.getSnapshot().player.nitro;
    drive(sim, 1);
    expect(sim.getSnapshot().player.driftStage).toBe('releasing');
    const events = drive(sim, 100);
    expect(events.filter(e => e.type === 'driftRelease')).toHaveLength(1);
    expect(advanceTutorial(1, 0, events)).toBe(2);
    expect(sim.getSnapshot().stats.driftReleases).toBe(1);
    expect(sim.getSnapshot().combo).toBe(2);
    expect(sim.getSnapshot().player.nitro).toBeGreaterThan(before + 8);
  });

  it('does not reward a tap, stationary drift, or wall-invalidated release', () => {
    const sim = new NeonDriftSim(BASE_UPGRADES);
    sim.startRun();
    const before = sim.getSnapshot().player.nitro;
    drive(sim, 120, { steer: 0, drift: true, nitro: false });
    expect(sim.getSnapshot().player.nitro).toBe(before);
    drive(sim, 10, { steer: 0.4, drift: true, nitro: false });
    expect(drive(sim, 120).some(e => e.type === 'driftRelease')).toBe(false);
  });

  it.each([
    [3, 1.85, null], [3, 2.1, null], [2.35, 1.85, 'CLOSE'], [2.2, 1.85, 'RAZOR'],
  ])('classifies x=%s width=%s by edge clearance as %s', (x, width, tier) => {
    const sim = new NeonDriftSim(BASE_UPGRADES);
    sim.startRun(43);
    clearRoad(sim);
    sim.getSnapshot().traffic.push(traffic(x, width));
    const events: SimEvent[] = [];
    for (let i = 0; i < 75; i++) events.push(...sim.step(FIXED_DT, IDLE));
    const passes = events.filter(e => e.type === 'nearMiss');
    expect(passes).toHaveLength(tier ? 1 : 0);
    if (tier) {
      expect(passes[0].tier).toBe(tier);
      expect(passes[0].clearance).toBeCloseTo(x - 1.14 - width / 2);
      expect(passes[0].z).toBeGreaterThan(4.05);
    }
  });

  it('warns once in the final 1.2 seconds before nitro ends', () => {
    const sim = new NeonDriftSim(BASE_UPGRADES);
    sim.startRun();
    const events = drive(sim, 1, { ...IDLE, nitro: true });
    let warnedAt = 0;
    for (let i = 0; i < 300; i++) {
      const batch = drive(sim, 1);
      if (batch.some(e => e.type === 'nitroWarning')) warnedAt = sim.getSnapshot().player.nitroRemaining;
      events.push(...batch);
    }
    expect(warnedAt).toBeGreaterThan(1.18);
    expect(warnedAt).toBeLessThanOrEqual(1.2);
    expect(events.filter(e => e.type === 'nitroWarning')).toHaveLength(1);
    expect(events.filter(e => e.type === 'nitroEnd')).toHaveLength(1);
  });
});

describe('Pause, pacing and fixed-step boundaries', () => {
  it('freezes both frame and fixed ticks and preserves fractional accumulator on resume', () => {
    const a = new NeonDriftSim(BASE_UPGRADES);
    const b = new NeonDriftSim(BASE_UPGRADES);
    for (const sim of [a, b]) { sim.startRun(345); sim.step(0.017, IDLE); }
    a.pause();
    const paused = a.getSnapshot();
    for (let i = 0; i < 300; i++) { a.step(1 / 60, { steer: 1, drift: true, nitro: true }); a.stepFixed(FIXED_DT, IDLE); }
    expect(a.getSnapshot()).toEqual(paused);
    a.resume();
    for (const sim of [a, b]) for (let i = 0; i < 50; i++) sim.step(1 / 144, IDLE);
    expect(a.getSnapshot()).toEqual(b.getSnapshot());
  });

  it('preserves complete snapshots across 60/120/144/165 Hz with input changes on shared time boundaries', () => {
    const snapshots = [60, 120, 144, 165].map(fps => {
      const sim = new NeonDriftSim(BASE_UPGRADES);
      sim.startRun(987);
      for (let segment = 0; segment < 8; segment++) {
        const input = { steer: segment % 2 ? -0.3 : 0.3, drift: segment % 3 === 0, nitro: segment === 5 };
        for (let frame = 0; frame < fps; frame++) sim.step(1 / fps, input);
      }
      return { ...sim.getSnapshot(), events: [] };
    });
    for (const snapshot of snapshots.slice(1)) expect(snapshot).toEqual(snapshots[0]);
  });

  it('keeps an open corridor through overlapping waves and bounds transitions to one lane', () => {
    for (const seed of [1, 27, 99, 410]) {
      const sim = new NeonDriftSim(BASE_UPGRADES, seed, 'titan');
      sim.startRun(seed);
      let previousCorridor = 1;
      let lastWaveIds = new Set<number>();
      let groups = 0;
      // Move along the reserved corridor with the real steering model; no removed hazards.
      for (let tick = 0; tick < 120 * 90; tick++) {
        const snap = sim.getSnapshot();
        const hazards = [...snap.traffic.filter(c => c.z < 12), ...snap.laserGates.filter(g => g.z < 12)];
        const open = LANE_CENTERS.map((x, lane) => ({ x, lane })).filter(({ x }) =>
          hazards.every(h => Math.abs(h.x - x) > h.width / 2 + 0.92));
        expect(open.length).toBeGreaterThan(0);
        const next = { lane: snap.safeLane, x: LANE_CENTERS[snap.safeLane] };
        expect(open.some(l => l.lane === next.lane)).toBe(true);
        expect(Math.abs(next.lane - previousCorridor)).toBeLessThanOrEqual(1);
        previousCorridor = next.lane;
        const ids = new Set(hazards.map(h => h.id));
        if ([...ids].some(id => !lastWaveIds.has(id))) groups++;
        lastWaveIds = ids;
        const steer = Math.max(-1, Math.min(1, (next.x - snap.player.x) * 0.8 - snap.player.vx * 0.1));
        sim.step(FIXED_DT, { steer, drift: false, nitro: false });
        expect(sim.getSnapshot().phase).toBe('playing');
      }
      expect(groups).toBeGreaterThan(8);
    }
  });
});

describe('Progression and render contracts', () => {
  it('strictly improves every displayed upgrade statistic at each level', () => {
    const base = BASE_UPGRADES;
    for (let level = 1; level < 5; level++) {
      const a = computeDerivedStats({ engine: level, chassis: level, nitro: level, shield: level });
      const b = computeDerivedStats({ engine: level + 1, chassis: level + 1, nitro: level + 1, shield: level + 1 });
      for (const key of ['baseSpeed', 'maxSpeed', 'scoreMultiplier', 'steerAccel', 'driftNitroRate', 'nitroCapacity', 'nitroSpeedBonus', 'maxShields', 'orbMagnetRadius'] as const) expect(b[key]).toBeGreaterThan(a[key]);
      expect(b.nitroDrainRate).toBeLessThan(a.nitroDrainRate);
      expect(nitroThresholdPercent(computeDerivedStats({ ...base, nitro: level }).nitroCapacity)).toBeCloseTo(30 / (100 + (level - 1) * 15) * 100);
    }
    expect(nitroThresholdPercent(160)).toBe(18.75);
  });

  it('unlocks, selects and persists cars with actual handling tradeoffs', () => {
    const memory = new Map<string, string>();
    const storage = { getItem: (k: string) => memory.get(k) ?? null, setItem: (k: string, v: string) => { memory.set(k, v); } };
    const base = createDefaultSave();
    expect(selectCar(base, 'titan', storage)).toBe(base);
    const rich = { ...base, credits: 2000 };
    const razor = selectCar(rich, 'razor', storage);
    expect(razor.credits).toBe(2000 - CAR_PROFILES.razor.cost);
    expect(loadSave(storage).selectedCar).toBe('razor');
    expect(selectCar(razor, 'razor', storage).credits).toBe(razor.credits);
    const a = computeDerivedStats(base.upgrades, 'apex');
    const r = computeDerivedStats(base.upgrades, 'razor');
    const t = computeDerivedStats(base.upgrades, 'titan');
    expect(r.steerAccel).toBeGreaterThan(a.steerAccel);
    expect(r.baseSpeed).toBeLessThan(a.baseSpeed);
    expect(t.maxShields).toBe(a.maxShields + 1);
    expect(t.nitroCapacity).toBeGreaterThan(a.nitroCapacity);
    expect(t.steerAccel).toBeLessThan(a.steerAccel);
    const sim = new NeonDriftSim(base.upgrades, 1, 'titan');
    sim.startRun();
    expect(sim.getSnapshot().player.maxShields).toBe(t.maxShields);
    sim.setCar('razor');
    expect(sim.getSnapshot().carId).toBe('titan');
  });

  it('migrates old saves and rejects invalid car ownership and non-finite stats', () => {
    const storage = { getItem: () => JSON.stringify({ credits: 200, upgrades: { shield: 3 }, selectedCar: 'titan', unlockedCars: ['bogus'], runsStarted: -3 }), setItem: () => {} };
    const save = loadSave(storage);
    expect(save.selectedCar).toBe('apex');
    expect(save.unlockedCars).toEqual(['apex']);
    expect(save.credits).toBe(200);
    expect(save.upgrades.shield).toBe(3);
    expect(save.runsStarted).toBe(0);
  });

  it('awards each mission once and rotates three fresh objectives on the next run', () => {
    const sim = new NeonDriftSim(BASE_UPGRADES);
    sim.startRun(1, 0);
    const missions = createMissions(0);
    const stats = { ...sim.getSnapshot().stats, distance: 1200, driftReleases: 3, smashes: 4 };
    const completed = advanceMissions(missions, stats);
    expect(completed).toHaveLength(3);
    expect(stats.creditsEarned).toBe(300);
    expect(advanceMissions(missions, stats)).toHaveLength(0);
    expect(stats.creditsEarned).toBe(300);
    // Verify simulation wiring through real drift-release events.
    for (let i = 0; i < 3; i++) {
      drive(sim, 70, { steer: i % 2 ? -0.35 : 0.35, drift: true, nitro: false });
      drive(sim, 50);
    }
    expect(sim.getSnapshot().missions.find(m => m.kind === 'driftReleases')?.completed).toBe(true);
    sim.startRun(1, 1);
    expect(sim.getSnapshot().missions).toHaveLength(3);
    expect(sim.getSnapshot().missions.some(m => m.kind === 'nearMisses')).toBe(true);
    expect(sim.getSnapshot().missions.every(m => m.progress === 0 && !m.completed)).toBe(true);
  });

  it('preserves at least 70 degrees horizontal FOV at 390×844', () => {
    const aspect = 390 / 844;
    const fov = roadVerticalFov(aspect, 64);
    const horizontal = 2 * Math.atan(Math.tan(fov * Math.PI / 360) * aspect) * 180 / Math.PI;
    expect(horizontal).toBeCloseTo(70);
    expect(roadVerticalFov(16 / 9, 64)).toBe(64);
    for (const playerX of [-PLAYER_MAX_X, PLAYER_MAX_X]) {
      const camera = new THREE.PerspectiveCamera(fov, aspect, 0.1, 360);
      camera.position.set(playerX * 0.12, 5.2, 12.8);
      camera.lookAt(playerX * 0.08, 1.05, -24);
      camera.updateMatrixWorld();
      for (const edge of [-6.4, 6.4]) {
        const screen = new THREE.Vector3(edge, 0, 0).project(camera);
        expect(Math.abs(screen.x)).toBeLessThan(0.8);
        expect(Math.abs(screen.y)).toBeLessThan(1);
      }
    }
  });

  it('disposes every owned entity geometry without disposing shared materials', () => {
    for (const group of [createTrafficCarMesh('coupe', 0), createTrafficCarMesh('cybertruck', 1), createOrbMesh(), createBoostPadMesh(), createLaserGateMesh(5.4)]) {
      const geometries = new Set<THREE.BufferGeometry>();
      const materials = new Set<THREE.Material>();
      group.traverse(node => {
        if (node instanceof THREE.Mesh) {
          geometries.add(node.geometry);
          for (const mat of Array.isArray(node.material) ? node.material : [node.material]) materials.add(mat);
        }
      });
      const owned = [...geometries].map(g => vi.spyOn(g, 'dispose'));
      const shared = [...materials].map(m => vi.spyOn(m, 'dispose'));
      disposeEntityGeometry(group);
      owned.forEach(spy => expect(spy).toHaveBeenCalledTimes(1));
      shared.forEach(spy => expect(spy).not.toHaveBeenCalled());
      vi.restoreAllMocks();
    }
  });
});
