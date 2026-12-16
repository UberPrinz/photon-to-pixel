import type { ReferenceShot, ReferenceShotOverrides } from '@ptp/lab-contract/reference-shot';

export const REFERENCE_SHOT: ReferenceShot = Object.freeze({
  lens: 'double-gauss',
  focalLength_mm: 50,
  fNumber: 2,
  sensorWidth_mm: 36,
  sensorHeight_mm: 24,
  pixelPitch_um: 4.3,
  bitDepth: 14,
  whitePoint: 'D65',
  wbK: 6504,
  iso: 100,
  shutter_s: 1 / 125,
  colorSpace: 'sRGB',
});

// Limits for persisted overrides of the reference card.
export const REFERENCE_SHOT_LIMITS = Object.freeze({
  fNumber: Object.freeze([1, 64] as const),
  shutter_s: Object.freeze([1 / 32000, 30] as const),
  iso: Object.freeze([25, 409600] as const),
  wbK: Object.freeze([2000, 12000] as const),
} satisfies Record<keyof ReferenceShotOverrides, readonly [number, number]>);

export function sanitizeReferenceShot(input: unknown): ReferenceShotOverrides {
  const clean: { -readonly [K in keyof ReferenceShotOverrides]: ReferenceShotOverrides[K] } = {};
  if (input === null || typeof input !== 'object' || Array.isArray(input)) return clean;

  for (const key of Object.keys(REFERENCE_SHOT_LIMITS) as (keyof ReferenceShotOverrides)[]) {
    if (!Object.hasOwn(input, key)) continue;
    const value: unknown = (input as Record<string, unknown>)[key];
    const [min, max] = REFERENCE_SHOT_LIMITS[key];
    if (typeof value === 'number' && Number.isFinite(value) && value >= min && value <= max) {
      clean[key] = value;
    }
  }
  return clean;
}

/** Keep valid persisted fields and apply valid incoming fields over them. */
export function mergeReferenceShotOverrides(persisted: unknown, incoming: unknown): ReferenceShotOverrides {
  return { ...sanitizeReferenceShot(persisted), ...sanitizeReferenceShot(incoming) };
}
