import { describe, expect, it } from 'vitest';
import { REFERENCE_SHOT, sanitizeReferenceShot } from '@ptp/physics';
import { manifest as airySpecimen } from '../../site/src/labs/ch2.airy-mtf/manifest.ts';

describe('REFERENCE_SHOT SSOT & ch2.airy-mtf manifest parity', () => {
  it('enforces ReferenceShot constants and sanitizes out-of-range overrides', () => {
    expect(REFERENCE_SHOT.focalLength_mm).toBe(50);
    expect(REFERENCE_SHOT.fNumber).toBe(2);
    expect(REFERENCE_SHOT.pixelPitch_um).toBe(4.3);
    expect(REFERENCE_SHOT.bitDepth).toBe(14);

    const cleaned = sanitizeReferenceShot({
      fNumber: 4,
      iso: 99999999, // out of range -> dropped
      wbK: 5200,
      shutter_s: -1, // out of range -> dropped
      focalLength_mm: 85, // not overridable -> ignored
    });

    expect(cleaned).toEqual({ fNumber: 4, wbK: 5200 });
  });

  it('derives Golden-accurate Airy radius, cutoff frequency, and photon energy for baseline f/2 & f/16', () => {
    const refOut = airySpecimen.derive({
      wavelength_nm: 550,
      fNumber: REFERENCE_SHOT.fNumber,
      gain_ev: 1.2,
      mode: 'airy',
    });
    // Research 01: 550 nm f/2 -> r1 = 1.3416 um, nu_c = 909.09 lp/mm, E = 2.2543 eV
    expect(refOut.airyRadius_um).toBeCloseTo(1.3416, 3);
    expect(refOut.cutoff_lpmm).toBeCloseTo(909.09, 1);
    expect(refOut.photonEnergy_eV).toBeCloseTo(2.2543, 3);

    const f16Out = airySpecimen.derive({
      wavelength_nm: 550,
      fNumber: 16,
      gain_ev: 1.8,
      mode: 'airy',
    });
    // Research 01 table: f/16 -> r1 = 10.733 um, nu_c = 113.64 lp/mm
    expect(f16Out.airyRadius_um).toBeCloseTo(10.733, 2);
    expect(f16Out.cutoff_lpmm).toBeCloseTo(113.64, 1);
  });
});
