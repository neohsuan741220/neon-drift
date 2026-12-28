import type { SimEvent } from './sim/types';

export type TutorialStep = 0 | 1 | 2 | 3;

export const TUTORIAL_HINT_DELAY_SEC = 10;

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

export function getTutorialCue(step: TutorialStep, stepElapsedSec = 0): string {
  const showHint = stepElapsedSec >= TUTORIAL_HINT_DELAY_SEC;
  if (step === 0) {
    return showHint
      ? '1 / 3 · STEER: hold A / D (or drag) to change lanes & grab orbs.'
      : '1 / 3 · STEER: drag left/right or A / D. Auto-acceleration is ON.';
  }
  if (step === 1) {
    return showHint
      ? '2 / 3 · DRIFT: hold SHIFT / DRIFT while steering, then release to bank Nitro!'
      : '2 / 3 · DRIFT: hold DRIFT / Shift while steering, then straighten!';
  }
  if (step === 2) {
    return showHint
      ? '3 / 3 · NITRO SMASH: charge to READY, tap SPACE / NITRO & smash traffic!'
      : '3 / 3 · NITRO: tap NITRO / Space, then smash a vehicle or gate!';
  }
  return '';
}
