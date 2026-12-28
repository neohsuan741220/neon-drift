import type { SimEvent } from './sim/types';

export type TutorialStep = 0 | 1 | 2 | 3;

export function advanceTutorial(
  step: TutorialStep,
  lateralDistance: number,
  events: readonly SimEvent[],
  skip = false,
): TutorialStep {
  if (skip) return 3;
  if (step === 0 && Math.abs(lateralDistance) > 0.8) step = 1;
  for (const event of events) {
    if (step === 0 && event.type === 'orb') step = 1;
    else if (step === 1 && event.type === 'driftRelease') step = 2;
    else if (step === 2 && event.type === 'smash') step = 3;
  }
  return step;
}
