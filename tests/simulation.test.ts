import { describe, expect, it } from 'vitest';
import { NeonDriftSim } from '../src/sim/simulation';
import { FIXED_DT, NITRO_MIN_ACTIVATE, type InputState, type UpgradeLevels } from '../src/sim/types';
import { computeDerivedStats, getUpgradeCost } from '../src/sim/upgrades';
import {
  applyRunResult,
  createDefaultSave,
  loadSave,
  purchaseUpgrade,
  type StorageLike,
} from '../src/storage';

const BASE_UPGRADES: UpgradeLevels = { engine: 1, chassis: 1, nitro: 1, shield: 1 };
const IDLE: InputState = { steer: 0, drift: false, nitro: false };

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

    for (let i = 0; i < 120; i++) {
      straight.stepFixed(FIXED_DT, IDLE);
      driftLv1.stepFixed(FIXED_DT, { steer: 1, drift: true, nitro: false });
      driftLv4.stepFixed(FIXED_DT, { steer: 1, drift: true, nitro: false });
    }

    expect(driftLv1.getSnapshot().player.nitro).toBeGreaterThan(straight.getSnapshot().player.nitro + 12);
    expect(driftLv4.getSnapshot().player.nitro).toBeGreaterThan(driftLv1.getSnapshot().player.nitro + 5);
    expect(Math.abs(driftLv1.getSnapshot().player.yaw)).toBeGreaterThan(0.2);
  });

  it('awards Near Miss bonus, nitro, and combo when passing closely beside traffic', () => {
    const sim = new NeonDriftSim(BASE_UPGRADES, 42);
    sim.startRun(42);
    const snap = sim.getSnapshot();
    // Place a single traffic car right beside the player at x = 2.4 (dx = 2.4, outside hitW ~1.73, inside nearMiss ~3.18)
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

    for (let i = 0; i < 40; i++) {
      const evs = sim.step(FIXED_DT, { steer: 0, drift: false, nitro: i === 0 });
      if (evs.some((e) => e.type === 'nitroStart')) sawNitroStart = true;
      if (evs.some((e) => e.type === 'smash')) sawSmash = true;
    }

    const after = sim.getSnapshot();
    expect(sawNitroStart).toBe(true);
    expect(sawSmash).toBe(true);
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
    expect(upgradedStats.maxShields).toBe(4);
    expect(upgradedStats.nitroCapacity).toBe(160);
  });
});
