export const CURVE_OFFSET_FACTOR = 0.00145;

/**
 * Single source of truth for horizontal road curvature displacement at world Z.
 * Player sits at z = 0 where offset is strictly 0 with C1-continuous zero slope.
 * For z < 0 (ahead of player), positive curvature bends the road right (+X)
 * and negative curvature bends it left (-X) monotonically with |z|.
 */
export function curveOffsetX(z: number, curvature: number): number {
  if (z >= 0 || curvature === 0) return 0;
  return curvature * z * z * CURVE_OFFSET_FACTOR;
}

/**
 * Road tangent yaw (radians around +Y) at world Z so arches, traffic, ramps,
 * and laser gates align cleanly with the curved highway.
 */
export function curveTangentYaw(z: number, curvature: number): number {
  if (z >= 0 || curvature === 0) return 0;
  return Math.atan(2 * curvature * z * CURVE_OFFSET_FACTOR);
}

export interface CurveSegment {
  endDist: number;
  targetCurvature: number;
  kind: 'straight' | 'left' | 'right';
}

const CYCLE_LENGTH = 1500;
const CURVE_SCHEDULE: readonly CurveSegment[] = [
  { endDist: 180, targetCurvature: 0, kind: 'straight' },
  { endDist: 420, targetCurvature: -0.68, kind: 'left' },
  { endDist: 560, targetCurvature: 0, kind: 'straight' },
  { endDist: 820, targetCurvature: 0.78, kind: 'right' },
  { endDist: 1080, targetCurvature: -0.82, kind: 'left' },
  { endDist: 1340, targetCurvature: 0.85, kind: 'right' },
  { endDist: 1500, targetCurvature: 0, kind: 'straight' },
];

/**
 * Curve schedule variation. Without a seed the canonical schedule is returned
 * (keeps legacy behaviour and unit tests stable). With a run seed, the opening
 * straight + first left curve (distance < 420 m, a straight segment boundary)
 * stay canonical, and each 1500 m cycle afterwards picks a mirrored / reordered
 * variant derived from the seed, so runs differ while staying deterministic.
 * Segment boundaries never move, so the target curvature only changes where the
 * canonical schedule already changes it.
 */
export type CurveVariant = 0 | 1 | 2 | 3;

function hashSeedCycle(seed: number, cycle: number): number {
  let h = ((seed >>> 0) ^ Math.imul(cycle + 1, 0x9e3779b1)) >>> 0;
  h = Math.imul(h ^ (h >>> 16), 0x85ebca6b) >>> 0;
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35) >>> 0;
  return (h ^ (h >>> 16)) >>> 0;
}

export function curveVariantForCycle(seed: number | undefined, cycle: number): CurveVariant {
  if (seed === undefined) return 0;
  // Later cycles advance the variant so a long run keeps changing.
  return ((hashSeedCycle(seed, 0) + cycle) % 4) as CurveVariant;
}

// Direction sign for each curved slot [180-420, 560-820, 820-1080, 1080-1340] per variant.
const VARIANT_SIGNS: Record<CurveVariant, readonly number[]> = {
  0: [-1, 1, -1, 1], // canonical
  1: [1, -1, 1, -1], // mirrored
  2: [-1, -1, 1, 1], // reordered S pattern
  3: [1, 1, -1, -1], // mirrored reordered
};
const CURVED_SLOTS = [1, 3, 4, 5];

function applyVariant(seg: CurveSegment, index: number, variant: CurveVariant): CurveSegment {
  const slot = CURVED_SLOTS.indexOf(index);
  if (variant === 0 || slot < 0) return seg;
  const curvature = VARIANT_SIGNS[variant][slot] * Math.abs(seg.targetCurvature);
  return {
    endDist: seg.endDist,
    targetCurvature: curvature,
    kind: curvature > 0 ? 'right' : 'left',
  };
}

export function sampleCurveSchedule(distance: number, seed?: number): CurveSegment {
  const cycle = Math.floor(distance / CYCLE_LENGTH);
  const d = ((distance % CYCLE_LENGTH) + CYCLE_LENGTH) % CYCLE_LENGTH;
  let index = 0;
  for (let i = 0; i < CURVE_SCHEDULE.length; i++) {
    if (d < CURVE_SCHEDULE[i].endDist) { index = i; break; }
  }
  const seg = CURVE_SCHEDULE[index];
  if (seed === undefined) return seg;
  const absDist = cycle * CYCLE_LENGTH + d;
  if (absDist < 420) return seg;
  return applyVariant(seg, index, curveVariantForCycle(seed, cycle));
}

/**
 * Telegraphs an upcoming sharp curve ~1.5s ahead of the player.
 * Returns -1 for left curve, +1 for right curve, 0 for none.
 */
export function getUpcomingCurveWarning(
  distance: number,
  speed: number,
  currentCurvature: number,
  seed?: number
): -1 | 0 | 1 {
  const lookAhead = sampleCurveSchedule(distance + Math.max(85, speed * 1.55), seed);
  if (Math.abs(lookAhead.targetCurvature) < 0.45) return 0;
  const dir = lookAhead.targetCurvature > 0 ? 1 : -1;
  const diff = Math.abs(lookAhead.targetCurvature - currentCurvature);
  if (Math.sign(currentCurvature) !== dir || diff > 0.25) {
    return dir;
  }
  return 0;
}
