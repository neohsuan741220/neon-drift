import { describe, expect, it } from 'vitest';
import { NeonAudioEngine } from '../src/audio';
import { NeonDriftSim } from '../src/sim/simulation';

describe('v4.2 Pre-submission P1 fixes', () => {
  it('P1-5: platform mute overrides unmuting external mute or local audio', () => {
    const audio = new NeonAudioEngine(false);
    expect(audio.isMuted()).toBe(false);

    audio.setPlatformMute(true);
    expect(audio.isPlatformMuted()).toBe(true);
    expect(audio.isMuted()).toBe(true);

    // Clearing external mute (e.g., ad finished or window focus) must NOT unmute platform mute
    audio.setExternalMute(true);
    audio.setExternalMute(false);
    expect(audio.isPlatformMuted()).toBe(true);
    expect(audio.isMuted()).toBe(true);

    audio.setPlatformMute(false);
    expect(audio.isPlatformMuted()).toBe(false);
    expect(audio.isMuted()).toBe(false);
  });

  it('P1-3: natural 3-lane blockade + wide ramp spawn triggers OVERFLY at normal highway speed', () => {
    const sim = new NeonDriftSim({ engine: 1, chassis: 1, nitro: 1, shield: 1 }, 20261229, 'apex');
    sim.startRun(20261229, 0);

    let wideRampSeen = false;
    let launched = false;
    let overflies = 0;

    // Step at 60 Hz for up to 35 seconds: dodge traffic safely until a wide ramp spawns,
    // then steer onto the blocked-lane half of the wide ramp to fly over the 3-lane blockade.
    const lanes = [-4.2, -1.4, 1.4, 4.2];
    for (let i = 0; i < 60 * 35; i++) {
      const snap = sim.getSnapshot();
      if (snap.phase !== 'playing') break;

      const wideRamp = snap.ramps.find((r) => r.width >= 5.0 && r.z < 0 && !r.triggered);
      let targetX = snap.player.x;
      if (snap.player.airborne) {
        // Hold line in mid-air to fly directly over the blockade car
        targetX = snap.player.x;
      } else if (wideRamp) {
        wideRampSeen = true;
        const blockadeCar = snap.traffic.find(
          (c) => Math.abs(c.x - wideRamp.x) < wideRamp.width * 0.6 && c.z < wideRamp.z,
        );
        targetX = blockadeCar ? blockadeCar.x : wideRamp.x;
      } else {
        // Pick the lane with the farthest nearest hazard
        let bestX = lanes[0];
        let bestClear = -1;
        for (const lx of lanes) {
          let nearest = 999;
          for (const c of snap.traffic) {
            if (c.z < 4 && Math.abs(c.x - lx) < 1.35) nearest = Math.min(nearest, -c.z);
          }
          for (const g of snap.laserGates) {
            if (g.z < 4 && Math.abs(g.x - lx) < g.width * 0.5 + 0.6) nearest = Math.min(nearest, -g.z);
          }
          if (nearest > bestClear) {
            bestClear = nearest;
            bestX = lx;
          }
        }
        targetX = bestX;
      }
      const dx = targetX - snap.player.x;
      const steer = Math.abs(dx) > 0.15 ? (dx > 0 ? 1 : -1) : 0;

      const events = sim.step(1 / 60, { steer, drift: false, nitro: false });
      for (const ev of events) {
        if (ev.type === 'rampLaunch') launched = true;
        if (ev.type === 'overfly') overflies++;
      }
      if (overflies > 0) break;
    }

    expect(wideRampSeen).toBe(true);
    expect(launched).toBe(true);
    expect(overflies).toBeGreaterThan(0);
  });
});
