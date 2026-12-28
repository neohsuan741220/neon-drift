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

export function sampleCurveSchedule(distance: number): CurveSegment {
  const d = ((distance % CYCLE_LENGTH) + CYCLE_LENGTH) % CYCLE_LENGTH;
  for (const seg of CURVE_SCHEDULE) {
    if (d < seg.endDist) return seg;
  }
  return CURVE_SCHEDULE[0];
}

/**
 * Telegraphs an upcoming sharp curve ~1.5s ahead of the player.
 * Returns -1 for left curve, +1 for right curve, 0 for none.
 */
export function getUpcomingCurveWarning(
  distance: number,
  speed: number,
  currentCurvature: number
): -1 | 0 | 1 {
  const lookAhead = sampleCurveSchedule(distance + Math.max(85, speed * 1.55));
  if (Math.abs(lookAhead.targetCurvature) < 0.45) return 0;
  const dir = lookAhead.targetCurvature > 0 ? 1 : -1;
  const diff = Math.abs(lookAhead.targetCurvature - currentCurvature);
  if (Math.sign(currentCurvature) !== dir || diff > 0.25) {
    return dir;
  }
  return 0;
}
