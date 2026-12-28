import { describe, expect, it } from 'vitest';
import { NeonDriftSim } from '../src/sim/simulation';
import { curveVariantForCycle, sampleCurveSchedule } from '../src/sim/track';
import { FIXED_DT, SECTOR_EVENT_INTERVAL, type InputState, type UpgradeLevels } from '../src/sim/types';
import { CAR_PROFILES, UPGRADE_SPECS } from '../src/sim/upgrades';

const BASE_UPGRADES: UpgradeLevels = { engine: 1, chassis: 1, nitro: 1, shield: 1 };
const IDLE: InputState = { steer: 0, drift: false, nitro: false };

interface Internals {
  player: { invulnTimer: number; speed: number; x: number };
  traffic: unknown[];
  laserGates: unknown[];
}

/** Drive forward while clearing lethal hazards so the run survives to long distances. */
function survive(sim: NeonDriftSim, seconds: number, onTick: (dt: number) => void): void {
  const inner = sim as unknown as Internals;
  const ticks = Math.round(seconds / FIXED_DT);
  for (let i = 0; i < ticks; i++) {
    inner.traffic.length = 0;
    inner.laserGates.length = 0;
    inner.player.invulnTimer = 5;
    sim.stepFixed(FIXED_DT, IDLE);
    onTick(FIXED_DT);
    if (sim.getSnapshot().phase !== 'playing') break;
  }
}

describe('v4.1 sector event pacing', () => {
  it('never chains sector events back-to-back and leaves normal road + ramp setpieces between them', () => {
    for (const seed of [1, 7, 42, 20261228]) {
      const sim = new NeonDriftSim(BASE_UPGRADES, seed);
      sim.startRun(seed);
      const events: { kind: 'start' | 'end'; dist: number }[] = [];
      let wasActive = false;
      const rampIds = new Set<number>();
      let wideRampSetpieces = 0;
      let normalRoadTicks = 0;
      let totalTicks = 0;
      let active = true;
      survive(sim, 150, () => {
        const snap = sim.getSnapshot();
        if (snap.phase !== 'playing') { active = false; return; }
        totalTicks++;
        const isActive = snap.sectorEvent !== null;
        if (isActive && !wasActive) events.push({ kind: 'start', dist: snap.stats.distance });
        if (!isActive && wasActive) events.push({ kind: 'end', dist: snap.stats.distance });
        wasActive = isActive;
        if (!isActive) normalRoadTicks++;
        for (const r of snap.ramps) {
          if (!rampIds.has(r.id)) {
            rampIds.add(r.id);
            if (r.width >= 5 && !isActive) wideRampSetpieces++;
          }
        }
      });
      expect(active).toBe(true);
      const starts = events.filter(e => e.kind === 'start');
      expect(starts.length).toBeGreaterThanOrEqual(3);
      // Every start after the first must come >= interval after the previous END.
      for (let i = 1; i < events.length; i++) {
        if (events[i].kind === 'start') {
          expect(events[i - 1].kind).toBe('end');
          expect(events[i].dist - events[i - 1].dist).toBeGreaterThanOrEqual(SECTOR_EVENT_INTERVAL - 2);
        }
      }
      // Normal highway occupies a meaningful share of the run.
      expect(normalRoadTicks / totalTicks).toBeGreaterThan(0.3);
      // Signature 3-lane blockade + wide ramp setpiece appears in normal play.
      expect(wideRampSetpieces).toBeGreaterThanOrEqual(3);
    }
  });
});

describe('v4.1 run seed & curve variation', () => {
  it('keeps the canonical schedule without a seed and before 420 m with any seed', () => {
    for (let d = 0; d < 6000; d += 10) {
      const c = sampleCurveSchedule(d);
      for (const seed of [1, 2, 3, 4, 5, 99]) {
        if (d < 420) expect(sampleCurveSchedule(d, seed).targetCurvature).toBe(c.targetCurvature);
      }
    }
    expect(sampleCurveSchedule(260).targetCurvature).toBeCloseTo(-0.68);
    expect(sampleCurveSchedule(620).targetCurvature).toBeCloseTo(0.78);
  });

  it('varies curves after 400 m across seeds while staying deterministic per seed', () => {
    const variants = new Set<number>();
    for (let seed = 1; seed <= 40; seed++) variants.add(curveVariantForCycle(seed, 0));
    expect(variants.size).toBe(4);
    const signatures = new Set<string>();
    for (let seed = 1; seed <= 12; seed++) {
      const sig: number[] = [];
      for (let d = 450; d < 6000; d += 25) sig.push(Math.sign(sampleCurveSchedule(d, seed).targetCurvature));
      signatures.add(sig.join(','));
      const again: number[] = [];
      for (let d = 450; d < 6000; d += 25) again.push(Math.sign(sampleCurveSchedule(d, seed).targetCurvature));
      expect(again).toEqual(sig);
    }
    expect(signatures.size).toBeGreaterThanOrEqual(3);
  });

  it('sim runs are deterministic with an explicit seed, canonical without one, and differ across seeds', () => {
    const run = (seed?: number) => {
      const sim = new NeonDriftSim(BASE_UPGRADES, 20261228);
      sim.startRun(seed);
      const samples: string[] = [];
      survive(sim, 60, () => {
        const s = sim.getSnapshot();
        samples.push(`${s.stats.distance.toFixed(2)}|${s.targetCurvature.toFixed(3)}|${s.traffic.map(c => c.lane).join('')}`);
      });
      return samples.join(';');
    };
    expect(run(1234)).toBe(run(1234));
    expect(run()).toBe(run());
    expect(run(1234)).not.toBe(run(987654));

    // Unseeded runs keep the canonical curve schedule (compare away from segment
    // boundaries; skip apex_rush which drives its own curvature).
    const sim = new NeonDriftSim(BASE_UPGRADES);
    sim.startRun();
    let checked = 0;
    let mismatch = 0;
    let prevSector: string | null = null;
    let sinceSectorEnd = 0;
    survive(sim, 60, (dt) => {
      const s = sim.getSnapshot();
      const kind = s.sectorEvent?.kind ?? null;
      if (prevSector === 'apex_rush' && kind !== 'apex_rush') sinceSectorEnd = 3;
      prevSector = kind;
      sinceSectorEnd = Math.max(0, sinceSectorEnd - dt);
      if (kind === 'apex_rush' || sinceSectorEnd > 0) return;
      const d = s.stats.distance;
      const here = sampleCurveSchedule(d).targetCurvature;
      if (Math.abs(sampleCurveSchedule(d - 3).targetCurvature - here) > 1e-9) return;
      checked++;
      if (Math.abs(s.targetCurvature - here) > 1e-9) mismatch++;
    });
    expect(checked).toBeGreaterThan(1000);
    expect(mismatch).toBe(0);
  });
});

describe('v4.1 economy stretch', () => {
  it('raises car unlock and upgrade costs', () => {
    expect(CAR_PROFILES.razor.cost).toBe(1200);
    expect(CAR_PROFILES.titan.cost).toBe(2400);
    for (const spec of UPGRADE_SPECS) {
      expect(spec.maxLevel).toBe(5);
      expect(spec.costs).toHaveLength(4);
      for (let i = 1; i < spec.costs.length; i++) expect(spec.costs[i]).toBeGreaterThan(spec.costs[i - 1]);
    }
  });
});
