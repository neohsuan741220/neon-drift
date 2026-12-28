/** Preserve at least 70 degrees of horizontal road coverage on tall displays. */
export function roadVerticalFov(aspect: number, verticalFov: number): number {
  const horizontalMinimum = 70 * Math.PI / 180;
  const portraitFov = 2 * Math.atan(Math.tan(horizontalMinimum / 2) / Math.max(0.1, aspect)) * 180 / Math.PI;
  return Math.max(verticalFov, portraitFov);
}
