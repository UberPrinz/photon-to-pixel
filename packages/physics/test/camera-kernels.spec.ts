import { expect, it } from 'vitest';
import {
  cdafFocusScores, cdafHillStep, depthOfField_mm, dualConversionGain, efcsRayTransmission,
  emva1288, focalPlaneShutter, focusMotorPosition_mm, fourTransistorReadout, hyperfocal_mm,
  irisBoundaryRadius_mm, irisVertices_mm, oclDisparity_px, pdafDefocus_mm, pdafDisparity_um,
  pwmFlicker, resetNoise_V, rollingShutterSkew, scanExposure_s, sinusoidalFlicker, starburstDirections_deg,
  type FocusSearch,
} from '../src/camera/index.ts';
import { siliconAbsorptionCoefficient_cm_inv } from '../src/data/index.ts';

it('uses the physical infinity limit for DoF and supports rounded iris edges', () => {
  const H_mm = hyperfocal_mm(50, 2.8, .03);
  expect(depthOfField_mm(50, 2.8, .03, H_mm).D_far_mm).toBe(Infinity);
  expect(depthOfField_mm(50, 2.8, .03, Infinity).D_near_mm).toBeCloseTo(H_mm - 50, 10);
  const vertexRadius_mm = Math.hypot(...irisVertices_mm(8, 2)[0]!);
  expect(irisBoundaryRadius_mm(22.5, 8, 2)).toBeCloseTo(2, 14);
  expect(irisBoundaryRadius_mm(22.5, 8, 2, 1)).toBeCloseTo(vertexRadius_mm, 14);
  expect(irisBoundaryRadius_mm(0, 8, 2, .5)).toBeCloseTo(vertexRadius_mm, 14);
  expect(new Set(starburstDirections_deg(9)).size).toBe(18);
});

it('resolves signed OCL shifts in both axes and sharpness rises at a contrast edge', () => {
  const data = [0, 1, 3, 8, 4, 2, 0, 1, 0, 0, 0];
  const right = [0, 0, ...data.slice(0, -2)];
  const top = [0, ...data.slice(0, -1)];
  const af = oclDisparity_px(data, right, top, data, 2);
  expect(af.horizontal.disparity_px).toBe(2);
  expect(af.vertical.disparity_px).toBeCloseTo(-1, 14);
  expect(pdafDefocus_mm(pdafDisparity_um(-.15, 5.6), 5.6)).toBeCloseTo(-.15, 14);
  expect(cdafFocusScores(Array(25).fill(.5), 5, 5).tenengrad).toBe(0);
  const edge = Array.from({ length: 25 }, (_, i) => Number(i % 5 > 1));
  const scores = cdafFocusScores(edge, 5, 5);
  expect(scores.tenengrad).toBeGreaterThan(0);
  expect(scores.modifiedLaplacian).toBeGreaterThan(0);
});

it('locks the contrast search after reversals and handles all three motor damping regimes', () => {
  const score = (position: number) => -((position - .4) ** 2);
  let position_mm = .25;
  let state: FocusSearch = { measuredPosition_mm: 0, score: score(0), step_mm: .25, direction: 1 };
  let locked = false;
  for (let i = 0; i < 40 && !locked; i += 1) {
    const next = cdafHillStep(state, position_mm, score(position_mm), 0, 1, .001);
    position_mm = next.nextPosition_mm;
    state = next.state;
    locked = next.locked;
  }
  expect(locked).toBe(true);
  expect(position_mm).toBeCloseTo(.4, 2);
  for (const damping of [.6, 1, 2]) {
    expect(focusMotorPosition_mm(0, 1, 2, 100, damping)).toBe(1);
    expect(focusMotorPosition_mm(2, 1, 2, 100, damping)).toBeCloseTo(2, 10);
  }
});

it('models scan timing, EFCS clipping, global exposure and whole-period flicker cancellation', () => {
  expect(focalPlaneShutter(24, 3.5, 4, .5).flashSync).toBe(true);
  expect(focalPlaneShutter(24, 3.5, 3.9, .5).flashSync).toBe(false);
  expect(efcsRayTransmission(.2, 3, -.25)).toBe(0);
  expect(efcsRayTransmission(.2, 3, 0)).toBe(1);
  expect(scanExposure_s(1, 0, .001)).toEqual(scanExposure_s(0, 0, .001));
  expect(rollingShutterSkew(24, 120, 0)).toEqual({ skew_mm: 0, angle_deg: 0 });
  for (const phase_s of [.0003, .0043, .0107]) {
    expect(sinusoidalFlicker(phase_s, .01, 100, 1)).toBeCloseTo(1, 14);
    expect(pwmFlicker(phase_s, .01, 1000, .3)).toBeCloseTo(.3, 14);
  }
});

it('uses Green tabulated silicon and cancels shared kTC and offset under CDS', () => {
  expect(siliconAbsorptionCoefficient_cm_inv(450)).toBeCloseTo(24100.0648, 3);
  expect(siliconAbsorptionCoefficient_cm_inv(550)).toBeCloseTo(6390.1137, 3);
  expect(siliconAbsorptionCoefficient_cm_inv(650)).toBeCloseTo(2789.9276, 3);
  const noise_V = resetNoise_V(300, 2);
  expect(noise_V).toBeCloseTo(.001439, 6);
  const a = fourTransistorReadout(12, 2, 3, -.02, noise_V);
  const b = fourTransistorReadout(12, 2, 3, .01, -noise_V);
  expect(a.cds_V).toBe(b.cds_V);
  expect(a.resetSample_V - a.signalSample_V).toBeCloseTo(a.cds_V, 14);
});

it('preserves EMVA PTC slope and the threshold while switching DCG charge capacity', () => {
  const low = dualConversionGain(319, 320, 2, 6, 1, 70, 35);
  const high = dualConversionGain(320, 320, 2, 6, 1, 70, 35);
  expect([low.mode, high.mode]).toEqual(['LCG', 'HCG']);
  expect(low.fullWell_e).toBeGreaterThan(high.fullWell_e);
  expect(high.readNoise_e * 4).toBeCloseTo(low.readNoise_e, 14);
  const input = {
    quantumEfficiency: .65, saturation_e: low.fullWell_e, gain_DN_per_e: .3, readNoise_e: low.readNoise_e,
    darkCurrent_e_s: .1, dsnu_DN: 1.2, prnu: .01, blackLevel_DN: 512,
  };
  const a = emva1288(input, 100, .2);
  expect(a.darkMean_DN).toBeCloseTo(512.006, 10);
  expect(a.temporalVariance_DN2 - a.darkVariance_DN2).toBeCloseTo(a.signal_DN * input.gain_DN_per_e, 13);
  expect(a.totalVariance_DN2).toBeGreaterThan(a.temporalVariance_DN2);
  expect(emva1288(input, a.threshold_photons, .2).temporalSnr).toBeCloseTo(1, 14);
});
