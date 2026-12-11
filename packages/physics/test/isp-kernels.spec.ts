import { expect, it } from 'vitest';
import * as isp from '../src/isp/index.ts';
import type { BayerLevels, Rgb } from '../src/isp/index.ts';

it('separates optical-black CFA channels and preserves negative RAW read noise', () => {
  const sample = [610, 512, 511, 509, 502, 507, 503, 506];
  const black = isp.estimateBlackLevels_DN(sample, 4, 2, { excluded: new Set([0]) });
  expect(black).toEqual([511, 510.5, 502.5, 506.5]);
  const normalized = isp.subtractBlackLevel([510, 510.5, 502.5, 506.5], 2, 2, black, 16383);
  expect(normalized[0]).toBeLessThan(0);
  expect(isp.zeroLightClippingBias([-0.02, 0.02])).toEqual({
    mean: 0, clippedMean: 0.01, bias: 0.01, clippedFraction: 0.5,
  });
});

it('repairs mapped edge defects using the same Bayer phase and leaves adjacent colors intact', () => {
  const plate: BayerLevels = [.15, .35, .55, .75];
  const data = Float64Array.from({ length: 25 }, (_, i) => plate[isp.bayerChannel(i % 5, Math.floor(i / 5))]);
  data[0] = 1;
  data[12] = 0;
  const result = isp.correctDefects(data, 5, 5, { staticPixels: [0, 12], dynamic: false });
  expect(result[0]).toBe(.15);
  expect(result[12]).toBe(.15);
  expect(result[1]).toBe(.35);
});

it('uses all four LSC grids and reduces the Gr/Gb offset on a flat field', () => {
  const factors = [2, 1, 1.5, 3];
  const mesh = factors.map(gain => new Float64Array(17 * 13).fill(gain)) as unknown as isp.LscMesh;
  expect(isp.cornerNoiseSigma(mesh, [1, 2, 1, .25])).toEqual(Array.from({ length: 4 }, () => [2, 2, 1.5, .75]));
  const shaded = isp.correctLensShading([.1, .2, .2, .1], 2, 2, mesh);
  expect(shaded[0]).toBe(.2);
  expect(shaded[3]).toBeCloseTo(.3, 14);
  const corrected = isp.correctGreenImbalance(shaded, 2, 2, .2);
  expect(Math.abs(corrected[1]! - corrected[2]!)).toBeLessThan(.02);
  expect(corrected[0]).toBe(shaded[0]);
  expect(corrected[3]).toBe(shaded[3]);
});

it('reconstructs a clipped green highlight from both surviving channels', () => {
  const simulation = isp.simulateMagentaHighlight([.52, 1, .65], 1.4);
  expect(simulation.normalized[1]).toBeCloseTo(1 / 1.4, 14);
  for (const mode of ['neutral', 'ratio'] as const) {
    const corrected = isp.recoverHighlight(simulation.raw, simulation.gains, mode);
    corrected.forEach(value => expect(value).toBeCloseTo(1.4, 14));
  }
  expect(isp.recoverHighlight(simulation.raw, simulation.gains, 'clip')).toEqual([1, 1, 1]);
});

it.each(['nearest', 'bilinear', 'malvar', 'hamilton-adams'] as const)(
  '%s recovers the known CFA samples and flat-field color even at odd-sized borders', method => {
    const colors: BayerLevels = [.06, .42, .42, .79];
    const raster = Float64Array.from({ length: 35 }, (_, i) => colors[isp.bayerChannel(i % 7, Math.floor(i / 7))]);
    const recovered = isp.demosaic(raster, 7, 5, method);
    const expected: Rgb = [colors[0], colors[1], colors[3]];
    recovered.forEach((value, i) => expect(value).toBeCloseTo(expected[i % 3]!, 14));
  },
);

it('centers DC, keeps both spatial frequency axes and inverts a complex 2D FFT', () => {
  const signal = Float64Array.from({ length: 4 * 8 }, (_, i) => 0.25 + 0.5 * (-1) ** (i % 4 + Math.floor(i / 4)));
  const spectrum = isp.fft2dMagnitude(signal, 4, 8);
  expect(spectrum.magnitude[0]).toBe(.5);
  expect(spectrum.magnitude[4 * 4 + 2]).toBe(.25);
  const re = signal.slice();
  const im = Float64Array.from(signal, (value, i) => value * (i / 32));
  const originalImag = im.slice();
  isp.transformFft2d({ re, im }, 4, 8);
  isp.transformFft2d({ re, im }, 4, 8, true);
  for (let i = 0; i < re.length; i++) {
    expect(re[i]).toBeCloseTo(signal[i]!, 14);
    expect(im[i]).toBeCloseTo(originalImag[i]!, 14);
  }
});

it('derives inverse color-space matrices and maps white through Bradford', () => {
  for (const space of Object.values(isp.COLOR_SPACES)) {
    isp.multiplyMatrices(space.toXyz, space.fromXyz).forEach((row, y) =>
      row.forEach((value, x) => expect(value).toBeCloseTo(Number(x === y), 13)));
    isp.multiplyMatrixVector(space.toXyz, [1, 1, 1]).forEach((value, i) =>
      expect(value).toBeCloseTo(space.white[i]!, 13));
  }
  for (const target of [isp.WHITE_D50, isp.WHITE_D60, isp.WHITE_D65]) {
    const convert = isp.bradfordAdaptation(isp.WHITE_D65, target);
    isp.multiplyMatrixVector(convert, isp.WHITE_D65).forEach((value, i) => expect(value).toBeCloseTo(target[i]!, 13));
  }
});

it('supports a 33³ LUT and applies the look in linear light before display encoding', () => {
  const identity: isp.Matrix3 = [[1, 0, 0], [0, 1, 0], [0, 0, 1]];
  const lut = isp.createLut3d(33, rgb => isp.mapRgb(rgb, value => value * .5));
  expect(isp.sampleLut3d(lut, [.76, .25, 1], 'tetrahedral')).toEqual([.38, .125, .5]);
  for (const name of ['warm-film', 'teal-orange', 'contrast-mono'] as const) {
    expect(isp.teachingLut(name).data.length).toBe(33 ** 3 * 3);
    expect(isp.teachingLut(name, 17).data.length).toBe(17 ** 3 * 3);
  }
  for (const size of [17, 33]) {
    const { scale, offset } = isp.lut3dTextureTransform(size);
    expect(offset).toBeCloseTo(0.5 / size, 15);
    expect(scale + offset).toBeCloseTo((size - 0.5) / size, 15);
  }
  const probe = isp.evaluateIspProbe(new Float64Array(25).fill(50), 5, 5, 2, 2, {
    black_DN: [0, 0, 0, 0], white_DN: 100, wb: [1, 1, 1], demosaic: 'malvar', ccm: identity, lut,
  });
  expect([probe.black, probe.defect, probe.shading, probe.balanced]).toEqual([.5, .5, .5, .5]);
  expect(probe.graded).toEqual([.25, .25, .25]);
  expect(probe.output[0]).toBeCloseTo(.5370987304831942, 13);
});

it('matches whole-frame RAW processing with a bounded probe crop at the center and Bayer borders', () => {
  const w = 31, h = 29;
  const data = Float64Array.from({ length: w * h }, (_, i) =>
    100 + 35 * Math.sin(i * .11) + 24 * Math.sin(i * .73));
  const black_DN: BayerLevels = [9, 11, 12, 14];
  const mesh = [0, 1, 2, 3].map(channel =>
    Float64Array.from({ length: 17 * 13 }, (_, j) => 1 + j * (.002 + channel * .001))) as unknown as isp.LscMesh;
  const wb: Rgb = [1.4, 1, 1.6];
  const params: isp.IspPipelineParams = {
    black_DN, white_DN: 500, mesh, greenThreshold: .08, wb, demosaic: 'hamilton-adams',
    ccm: [[1, 0, 0], [0, 1, 0], [0, 0, 1]], defects: { staticPixels: [12 * w + 15, 28 * w + 30] },
  };
  const black = isp.subtractBlackLevel(data, w, h, black_DN, params.white_DN);
  const defect = isp.correctDefects(black, w, h, params.defects);
  const shading = isp.correctLensShading(defect, w, h, mesh);
  const green = isp.correctGreenImbalance(shading, w, h, .08);
  const balanced = isp.applyMosaicWhiteBalance(green, w, h, wb);
  const rgb = isp.demosaic(balanced, w, h, 'hamilton-adams');
  for (const [x, y] of [[16, 13], [0, 0], [30, 1], [1, 28], [30, 28]] as const) {
    const probe = isp.evaluateIspProbe(data, w, h, x, y, params);
    const j = 3 * (y * w + x);
    expect(probe.demosaiced).toEqual(Array.from(rgb.slice(j, j + 3)));
  }
});
