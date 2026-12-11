import { describe, expect, it } from 'vitest';
import { REFERENCE_SHOT, REFERENCE_SHOT_LIMITS, mergeReferenceShotOverrides, sanitizeReferenceShot } from '@ptp/physics';

describe('reference shot', () => {
  it('exposes the frozen default card', () => {
    expect(REFERENCE_SHOT).toEqual({
      lens: 'double-gauss', focalLength_mm: 50, fNumber: 2, sensorWidth_mm: 36,
      sensorHeight_mm: 24, pixelPitch_um: 4.3, bitDepth: 14, whitePoint: 'D65',
      wbK: 6504, iso: 100, shutter_s: 0.008, colorSpace: 'sRGB',
    });
    expect(Object.isFrozen(REFERENCE_SHOT)).toBe(true);
  });

  it('keeps valid overrides and drops invalid or fixed fields independently', () => {
    expect(sanitizeReferenceShot({
      fNumber: 2.8, shutter_s: 0, iso: 400, wbK: '5500', focalLength_mm: 85,
    })).toEqual({ fNumber: 2.8, iso: 400 });
    expect(sanitizeReferenceShot({
      fNumber: REFERENCE_SHOT_LIMITS.fNumber[1], shutter_s: 0.5,
      iso: Infinity, wbK: REFERENCE_SHOT_LIMITS.wbK[0],
    })).toEqual({ fNumber: REFERENCE_SHOT_LIMITS.fNumber[1], shutter_s: 0.5, wbK: REFERENCE_SHOT_LIMITS.wbK[0] });
  });

  it('drops inherited keys and malformed storage values', () => {
    for (const invalid of [undefined, null, [], 5, 'invalid', Object.create({ iso: 400 })]) {
      expect(sanitizeReferenceShot(invalid)).toEqual({});
    }
  });

  it('merges valid incoming overrides even when persisted fields are malformed', () => {
    expect(mergeReferenceShotOverrides(null, { shutter_s: .01 })).toEqual({ shutter_s: .01 });
    expect(mergeReferenceShotOverrides({ fNumber: 2, iso: 0, wbK: 6504 },
      { iso: 800, fNumber: 4, wbK: 'invalid', focalLength_mm: 85 }))
      .toEqual({ fNumber: 4, iso: 800, wbK: 6504 });
  });
});
