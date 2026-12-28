import { describe, expect, it } from 'vitest';
import { advanceTutorial, getTutorialCue, TUTORIAL_HINT_DELAY_SEC, type TutorialStep } from '../src/onboarding';
import { NeonDriftSim } from '../src/sim/simulation';

describe('v3 Onboarding & Revive improvements', () => {
  it('never auto-completes onboarding when the player takes no action', () => {
    let step: TutorialStep = 0;
    for (let i = 0; i < 1000; i++) {
      step = advanceTutorial(step, 0, []);
    }
    expect(step).toBe(0);

    // Step 0 -> 1 requires steer or orb
    step = advanceTutorial(step, 1.0, []);
    expect(step).toBe(1);

    // Step 1 stays 1 without driftRelease
    step = advanceTutorial(step, 2.0, [{ type: 'orb', x: 0, z: 0, points: 50, credits: 5 }]);
    expect(step).toBe(1);

    // Step 1 -> 2 on driftRelease
    step = advanceTutorial(step, 0, [{ type: 'driftRelease', nitro: 14 }]);
    expect(step).toBe(2);

    // Step 2 stays 2 on nitroStart alone (requires smash)
    step = advanceTutorial(step, 0, [{ type: 'nitroStart' }]);
    expect(step).toBe(2);

    // Step 2 -> 3 on smash
    step = advanceTutorial(step, 0, [{ type: 'smash', x: 0, z: 0, points: 300, combo: 2, colorIndex: 0 }]);
    expect(step).toBe(3);

    // Explicit skip works from any step
    expect(advanceTutorial(0, 0, [], true)).toBe(3);

    // Stuck hint activates after threshold without advancing step
    expect(getTutorialCue(0, 0)).not.toEqual(getTutorialCue(0, TUTORIAL_HINT_DELAY_SEC + 1));
  });

  it('revive restores player to playing state with 1 shield, invulnerability, and clears immediate hazards', () => {
    const sim = new NeonDriftSim({ engine: 1, chassis: 1, nitro: 1, shield: 1 }, 42, 'apex');
    sim.startRun(42, 0);

    // Force player shields to 0 and collide with a traffic car to trigger crashing/gameover
    const snapBefore = sim.getSnapshot();
    const internal = sim as unknown as {
      player: { shields: number; invulnTimer: number; x: number };
      traffic: { id: number; lane: number; x: number; z: number; speed: number; width: number; length: number; archetype: 'coupe'; colorIndex: number; nearMissed: boolean; smashed: boolean }[];
    };
    internal.player.shields = 0;
    internal.player.invulnTimer = 0;
    internal.traffic.push({
      id: 9999,
      lane: 1,
      x: snapBefore.player.x,
      z: 0,
      speed: 20,
      width: 2.0,
      length: 4.4,
      archetype: 'coupe',
      colorIndex: 0,
      nearMissed: false,
      smashed: false,
    });

    // Step until crashing -> gameover
    for (let i = 0; i < 80; i++) {
      sim.step(0.02, { steer: 0, drift: false, nitro: false });
      if (sim.getSnapshot().phase === 'gameover') break;
    }
    expect(sim.getSnapshot().phase).toBe('gameover');

    const revived = sim.revive();
    expect(revived).toBe(true);
    const afterRevive = sim.getSnapshot();
    expect(afterRevive.phase).toBe('playing');
    expect(afterRevive.player.shields).toBe(1);
    expect(afterRevive.player.invulnTimer).toBeGreaterThan(2.0);
    expect(afterRevive.deathCause).toBeNull();
    // No hazards left in immediate collision corridor (-32..16)
    expect(afterRevive.traffic.every((t) => t.z <= -32 || t.z >= 16)).toBe(true);
  });
});
