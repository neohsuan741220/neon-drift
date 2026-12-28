import * as THREE from 'three';
import { describe, expect, it, vi } from 'vitest';
import { disposeEntityGeometry } from '../src/render/resources';
import { createGapMarkerMesh, createRampMesh } from '../src/render/trafficMesh';
import { NeonDriftSim } from '../src/sim/simulation';
import { curveOffsetX, curveTangentYaw, getUpcomingCurveWarning, sampleCurveSchedule } from '../src/sim/track';
import {
  AIRBORNE_CLEARANCE_Y,
  FIXED_DT,
  LANE_CENTERS,
  type InputState,
  type SimEvent,
  type UpgradeLevels,
} from '../src/sim/types';

const BASE_UPGRADES: UpgradeLevels = { engine: 1, chassis: 1, nitro: 1, shield: 1 };
const IDLE: InputState = { steer: 0, drift: false, nitro: false };

describe('v4 Track Curvature, Centrifugal Force & Apex Drift', () => {
  it('curveOffsetX is strictly 0 at player z=0 and monotonic with |z| ahead of player', () => {
    for (const c of [-1, -0.5, 0, 0.5, 1]) {
      expect(curveOffsetX(0, c)).toBe(0);
      expect(curveOffsetX(10, c)).toBe(0);
      expect(curveTangentYaw(0, c)).toBe(0);
    }

    const zs = [-20, -60, -120, -200];
    for (let i = 1; i < zs.length; i++) {
      expect(curveOffsetX(zs[i], 0.8)).toBeGreaterThan(curveOffsetX(zs[i - 1], 0.8));
      expect(curveOffsetX(zs[i], -0.8)).toBeLessThan(curveOffsetX(zs[i - 1], -0.8));
    }
    // Sign symmetry
    expect(curveOffsetX(-100, -0.75)).toBeCloseTo(-curveOffsetX(-100, 0.75), 6);
    // Tangent aligns with curve bend direction
    expect(curveTangentYaw(-100, 0.8)).toBeLessThan(0);
    expect(curveTangentYaw(-100, -0.8)).toBeGreaterThan(0);
  });

  it('telegraphs upcoming sharp bends ~1.5s ahead', () => {
    expect(sampleCurveSchedule(50).targetCurvature).toBe(0);
    // At distance 110m, speed 70m/s -> looks ahead ~108m to 218m (left curve segment!)
    expect(getUpcomingCurveWarning(110, 70, 0)).toBe(-1);
    // At distance 490m, speed 70m/s -> looks ahead to ~598m (right curve segment!)
    expect(getUpcomingCurveWarning(490, 70, 0)).toBe(1);
  });

  it('applies centrifugal push toward the outside of a curve', () => {
    const rightCurveSim = new NeonDriftSim(BASE_UPGRADES, 11);
    rightCurveSim.startRun(11);
    const leftCurveSim = new NeonDriftSim(BASE_UPGRADES, 11);
    leftCurveSim.startRun(11);

    // Position both runs inside right vs left curve segments
    const rInt = rightCurveSim as unknown as { stats: { distance: number }; curvature: number; targetCurvature: number };
    const lInt = leftCurveSim as unknown as { stats: { distance: number }; curvature: number; targetCurvature: number };
    rInt.stats.distance = 620; // right curve segment (+0.78)
    rInt.curvature = 0.78;
    rInt.targetCurvature = 0.78;
    lInt.stats.distance = 260; // left curve segment (-0.68)
    lInt.curvature = -0.68;
    lInt.targetCurvature = -0.68;

    for (let i = 0; i < 60; i++) {
      rightCurveSim.getSnapshot().traffic.length = 0;
      rightCurveSim.getSnapshot().laserGates.length = 0;
      rightCurveSim.getSnapshot().ramps.length = 0;
      leftCurveSim.getSnapshot().traffic.length = 0;
      leftCurveSim.getSnapshot().laserGates.length = 0;
      leftCurveSim.getSnapshot().ramps.length = 0;
      rightCurveSim.stepFixed(FIXED_DT, IDLE);
      leftCurveSim.stepFixed(FIXED_DT, IDLE);
    }

    // Right curve (+curvature) pushes player left (-X); left curve pushes player right (+X)
    expect(rightCurveSim.getSnapshot().player.x).toBeLessThan(-0.8);
    expect(leftCurveSim.getSnapshot().player.x).toBeGreaterThan(0.8);
  });

  it('awards +50% drift nitro charge and apexDrift event when drifting into the inside apex', () => {
    const apexSim = new NeonDriftSim(BASE_UPGRADES, 33);
    apexSim.startRun(33);
    const outsideSim = new NeonDriftSim(BASE_UPGRADES, 33);
    outsideSim.startRun(33);

    const aInt = apexSim as unknown as { stats: { distance: number }; curvature: number; targetCurvature: number; player: { x: number } };
    const oInt = outsideSim as unknown as { stats: { distance: number }; curvature: number; targetCurvature: number; player: { x: number } };
    // Place both in a right curve (+0.78), starting left of center so neither scrapes wall while steering right
    aInt.stats.distance = 620;
    aInt.curvature = 0.78;
    aInt.targetCurvature = 0.78;
    aInt.player.x = -2.8;

    // Outside sim in straight road (curvature = 0) with identical right drift
    oInt.stats.distance = 10;
    oInt.curvature = 0;
    oInt.targetCurvature = 0;
    oInt.player.x = -2.8;

    const apexEvents: SimEvent[] = [];
    for (let i = 0; i < 80; i++) {
      apexSim.getSnapshot().traffic.length = 0;
      apexSim.getSnapshot().orbs.length = 0;
      apexSim.getSnapshot().ramps.length = 0;
      apexSim.getSnapshot().laserGates.length = 0;
      outsideSim.getSnapshot().traffic.length = 0;
      outsideSim.getSnapshot().orbs.length = 0;
      outsideSim.getSnapshot().ramps.length = 0;
      outsideSim.getSnapshot().laserGates.length = 0;

      apexEvents.push(...apexSim.step(FIXED_DT, { steer: 0.7, drift: true, nitro: false }));
      outsideSim.step(FIXED_DT, { steer: 0.7, drift: true, nitro: false });
    }

    expect(apexSim.getSnapshot().player.nitro).toBeGreaterThan(outsideSim.getSnapshot().player.nitro + 1.5);
    expect(apexEvents.some(e => e.type === 'apexDrift')).toBe(true);
    expect(apexSim.getSnapshot().stats.apexDrifts).toBeGreaterThanOrEqual(1);
  });
});

describe('v4 Neon Ramps, Airtime Physics, Overfly & Landing Boost', () => {
  it('launches off a ramp, flies safely OVER traffic with OVERFLY bonus, collects aerial orbs, and triggers landing boost', () => {
    const sim = new NeonDriftSim(BASE_UPGRADES, 55);
    sim.startRun(55);
    const snap0 = sim.getSnapshot();
    snap0.traffic.length = 0;
    snap0.orbs.length = 0;
    snap0.boostPads.length = 0;
    snap0.laserGates.length = 0;

    // Place a ramp right ahead, a traffic car behind it, and an aerial orb along the jump arc
    snap0.ramps.push({ id: 9001, x: 0, z: -2, width: 5.4, length: 11, triggered: false });
    snap0.traffic.push({
      id: 9002,
      lane: 1,
      x: 0,
      z: -24,
      speed: 25,
      width: 2.1,
      length: 4.7,
      archetype: 'cybertruck',
      colorIndex: 0,
      nearMissed: false,
      smashed: false,
      overflown: false,
    });
    snap0.orbs.push({ id: 9003, x: 0, y: 3.1, z: -30, collected: false, phase: 0 });

    const allEvents: SimEvent[] = [];
    let peakY = 0;
    let sawAirborne = false;
    const shieldsBefore = sim.getSnapshot().player.shields;

    for (let i = 0; i < 200; i++) {
      const evs = sim.step(FIXED_DT, IDLE);
      allEvents.push(...evs);
      const s = sim.getSnapshot();
      if (s.player.airborne) sawAirborne = true;
      if (s.player.y > peakY) peakY = s.player.y;
    }

    const finalSnap = sim.getSnapshot();
    expect(sawAirborne).toBe(true);
    expect(peakY).toBeGreaterThan(AIRBORNE_CLEARANCE_Y + 1.5);
    expect(allEvents.some(e => e.type === 'rampLaunch')).toBe(true);
    expect(allEvents.some(e => e.type === 'overfly')).toBe(true);
    expect(allEvents.some(e => e.type === 'orb')).toBe(true);
    expect(allEvents.some(e => e.type === 'landingBoost')).toBe(true);
    expect(finalSnap.player.shields).toBe(shieldsBefore);
    expect(finalSnap.player.airborne).toBe(false);
    expect(finalSnap.player.landingBoostTimer).toBeGreaterThan(0);
    expect(finalSnap.stats.rampsCleared).toBe(1);
    expect(finalSnap.stats.overflies).toBe(1);
  });
});

describe('v4 Sector Events & Laser Gate Gauntlet', () => {
  it('triggers LASER GAUNTLET at 600m with passable open gaps, and supports Nitro GATE BREACH & airborne clearance', () => {
    const sim = new NeonDriftSim({ ...BASE_UPGRADES, engine: 4 }, 77);
    sim.startRun(77);

    let sawStart = false;
    let sawGauntletGate = false;
    for (let i = 0; i < 120 * 16; i++) {
      const snap = sim.getSnapshot();
      const targetX = LANE_CENTERS[snap.safeLane];
      const steer = Math.max(-1, Math.min(1, (targetX - snap.player.x) * 0.8 - snap.player.vx * 0.1));
      const evs = sim.step(FIXED_DT, { steer, drift: false, nitro: false });
      if (evs.some(e => e.type === 'sectorEventStart' && e.kind === 'laser_gauntlet')) {
        sawStart = true;
      }
      if (sim.getSnapshot().laserGates.some(g => g.isGauntlet)) {
        sawGauntletGate = true;
        // Verify the open gap lane is strictly clear of all active laser segments
        const s = sim.getSnapshot();
        const openX = LANE_CENTERS[s.safeLane];
        for (const g of s.laserGates) {
          expect(Math.abs(g.x - openX)).toBeGreaterThan(g.width * 0.5 + 0.92);
        }
      }
      expect(sim.getSnapshot().phase).toBe('playing');
    }
    expect(sawStart).toBe(true);
    expect(sawGauntletGate).toBe(true);
  });

  it('damages shield on active laser hit, shatters with Nitro GATE BREACH, and clears when airborne', () => {
    // 1. Normal hit breaks shield
    const hitSim = new NeonDriftSim(BASE_UPGRADES, 90);
    hitSim.startRun(90);
    hitSim.getSnapshot().traffic.length = 0;
    hitSim.getSnapshot().laserGates.push({ id: 8001, x: 0, z: -2, width: 2.6, smashed: false });
    const shields0 = hitSim.getSnapshot().player.shields;
    let evs: SimEvent[] = [];
    for (let i = 0; i < 12; i++) evs.push(...hitSim.step(FIXED_DT, IDLE));
    expect(evs.some(e => e.type === 'shieldBreak')).toBe(true);
    expect(hitSim.getSnapshot().player.shields).toBe(shields0 - 1);

    // 2. Nitro shatters for GATE BREACH!
    const breachSim = new NeonDriftSim(BASE_UPGRADES, 91);
    breachSim.startRun(91);
    breachSim.getSnapshot().traffic.length = 0;
    breachSim.getSnapshot().laserGates.push({ id: 8002, x: 0, z: -4, width: 2.6, smashed: false });
    evs = [];
    for (let i = 0; i < 20; i++) {
      evs.push(...breachSim.step(FIXED_DT, { steer: 0, drift: false, nitro: i === 0 }));
    }
    expect(evs.some(e => e.type === 'gateBreach')).toBe(true);
    expect(breachSim.getSnapshot().player.shields).toBe(shields0);

    // 3. Airborne y > AIRBORNE_CLEARANCE_Y clears laser gate cleanly
    const airSim = new NeonDriftSim(BASE_UPGRADES, 92);
    airSim.startRun(92);
    airSim.getSnapshot().traffic.length = 0;
    airSim.getSnapshot().laserGates.push({ id: 8003, x: 0, z: -2, width: 2.6, smashed: false });
    const aInt = airSim as unknown as { player: { y: number; vy: number; airborne: boolean } };
    aInt.player.y = 2.6;
    aInt.player.vy = 2;
    aInt.player.airborne = true;
    evs = [];
    for (let i = 0; i < 15; i++) evs.push(...airSim.step(FIXED_DT, IDLE));
    expect(evs.some(e => e.type === 'shieldBreak' || e.type === 'crash')).toBe(false);
    expect(airSim.getSnapshot().player.shields).toBe(shields0);
  });

  it('disposes ramp and gap marker geometries cleanly without disposing shared materials', () => {
    for (const group of [createRampMesh(5.4, 11), createGapMarkerMesh(2.7)]) {
      const geometries = new Set<THREE.BufferGeometry>();
      const materials = new Set<THREE.Material>();
      group.traverse(node => {
        if (!(node instanceof THREE.Mesh)) return;
        geometries.add(node.geometry);
        for (const m of Array.isArray(node.material) ? node.material : [node.material]) materials.add(m);
      });
      const geoSpies = [...geometries].map(g => vi.spyOn(g, 'dispose'));
      const matSpies = [...materials].map(m => vi.spyOn(m, 'dispose'));
      disposeEntityGeometry(group);
      expect(geoSpies.length).toBeGreaterThan(0);
      expect(geoSpies.every(s => s.mock.calls.length === 1)).toBe(true);
      expect(matSpies.every(s => s.mock.calls.length === 0)).toBe(true);
    }
  });
});
