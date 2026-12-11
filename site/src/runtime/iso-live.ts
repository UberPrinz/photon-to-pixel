import type { IsoCameraProjection } from './iso-gl-layer';

/**
 * Pure isometric screen-space offset for translating an Anatomy SVG group
 * along a world-space vector [dx, dy, dz] without rebuilding paths.
 */
export function isoTranslateAttr(
  dx: number,
  dy: number,
  dz: number,
  projection: IsoCameraProjection,
): string {
  const a = ((projection.azimuth ?? 45) * Math.PI) / 180;
  const e = ((projection.elevation ?? 30) * Math.PI) / 180;
  const k = projection.scale * Math.sqrt(1.6);
  const sx = k * (dx * Math.sin(a) - dy * Math.cos(a));
  const sy = k * ((dx * Math.cos(a) + dy * Math.sin(a)) * Math.sin(e) - dz * Math.cos(e));
  return `translate(${sx.toFixed(2)} ${sy.toFixed(2)})`;
}

export function setSvgTranslate(
  el: Element | null,
  dx: number,
  dy: number,
  dz: number,
  projection: IsoCameraProjection,
): void {
  if (!el) return;
  el.setAttribute('transform', isoTranslateAttr(dx, dy, dz, projection));
}
