import { expect, it } from 'vitest';
import * as display from '../src/display/index.ts';
import { multiplyMatrices } from '../src/isp/colorMatrix.ts';
import type { Rgb } from '../src/isp/bayer.ts';

it('aligns a translated tile and caches the untouched 16×16 complex spectra', () => {
  const surface = (x: number, y: number) => .4 + .1 * Math.sin(.75 * x) + .15 * Math.cos(.4 * y)
    + .07 * Math.sin(.24 * x + .38 * y);
  const ref = Float64Array.from({ length: 40 ** 2 }, (_, i) => surface(i % 40, Math.floor(i / 40)));
  const translated = Float64Array.from({ length: 40 ** 2 }, (_, i) => surface(i % 40 - 2, Math.floor(i / 40) + 2));
  const cache = display.prepareFftBurst([ref, translated], 40, 40, { channels: 1, subpixel: false });
  const tile = cache.tiles.find(tile => tile.x_px === 8 && tile.y_px === 8)!;
  expect(tile.shifts[1]).toEqual({ dx_px: 2, dy_px: -2 });
  expect(tile.frames[0]!.spectra[0]!.re).toHaveLength(256);
  expect(tile.frames[0]!.spectra[0]!.re).toEqual(tile.frames[1]!.spectra[0]!.re);
  const saved = tile.frames[1]!.spectra[0]!.re.slice();
  const reject = display.fuseFftBurst(cache, { sigma: 0 }).pixels;
  const merge = display.fuseFftBurst(cache, { sigma: .1 }).pixels;
  expect(reject[17 * 40 + 16]).toBeCloseTo(ref[17 * 40 + 16]!, 14);
  expect(merge[17 * 40 + 16]).toBeCloseTo(ref[17 * 40 + 16]!, 14);
  expect(tile.frames[1]!.spectra[0]!.re).toEqual(saved);
});

it.each(['y', 'rgb'] as const)('stitches and 2× resamples a uniform RGB burst in %s mode', mode => {
  const pixel: Rgb = [.23, .47, .86];
  const uniform = Float64Array.from({ length: 13 * 9 * 3 }, (_, i) => pixel[i % 3]!);
  const cache = display.prepareFftBurst([uniform, uniform], 13, 9, { mode });
  const result = display.fuseFftBurst(cache, { scale: 2 });
  expect([result.w_px, result.h_px]).toEqual([26, 18]);
  for (let i = 0; i < result.pixels.length; i++) expect(result.pixels[i]).toBeCloseTo(pixel[i % 3]!, 13);
});

it('keeps AgX inset and outset inverse in row-major order', () => {
  multiplyMatrices(display.AGX_INSET, display.AGX_OUTSET).forEach((row, y) =>
    row.forEach((value, x) => expect(Math.abs(value - Number(x === y))).toBeLessThan(4e-15)));
  expect(display.agxTonemap([10, 0, 0])[1]).toBeGreaterThan(.3);
  expect(display.agxTonemap([0, 0, 10])[0]).toBeGreaterThan(.4);
});

it('round-trips colored HLG with a peak-dependent OOTF', () => {
  const original: Rgb = [.3, .72, .12];
  for (const peak of [400, 1000]) {
    const rgb = display.inverseHlgEotf(display.hlgEotf_nits(original, peak), peak);
    rgb.forEach((value, c) => expect(value).toBeCloseTo(original[c]!, 13));
  }
});

it('reconstructs chroma at an odd edge without discarding luma or singleton samples', () => {
  const raster = Array.from({ length: 15 }, (_, i) => [100 + i, 110 + 10 * (i % 5), 120]).flat();
  const samples = [15, 9, 6];
  for (const [i, mode] of (['444', '422', '420'] as const).entries()) {
    const planes = display.subsampleChroma(raster, 5, 3, mode);
    expect(planes.cb.length).toBe(samples[i]);
    const restored = display.restoreChroma(planes, 'nearest');
    expect(restored[42]).toBe(114);
    expect(restored[43]).toBe(150);
    expect(restored[44]).toBe(120);
  }
});

it('inverts the level-shifted DCT, preserves its basis energy and scales both Annex K tables', () => {
  const signal = Float64Array.from({ length: 64 }, (_, i) => 128 + Math.sin(i * .15) * 41);
  const reconstructed = display.jpegIdct(display.jpegDct(signal));
  reconstructed.forEach((value, i) => expect(Math.abs(value - signal[i]!)).toBeLessThan(2e-12));
  const pattern = display.jpegBasis(4, 6);
  expect(pattern.reduce((sum, x) => sum + x*x, 0)).toBeCloseTo(1, 13);
  expect(display.jpegQuantizationTable(50, true)).toEqual(Uint8Array.from(display.JPEG_CHROMINANCE_ANNEX_K));
  expect(display.jpegQuantizationTable(100, true).every(value => value === 1)).toBe(true);
  expect(display.jpegQuantizationTable(1).every(value => value === 255)).toBe(true);
});

it('compares display bit depth, blue-noise thresholds, PenTile and PWM average brightness', () => {
  const mask = display.blueNoiseMask(16, 5);
  expect(mask).toEqual(display.blueNoiseMask(16, 5));
  expect(new Set(mask).size).toBe(mask.length);
  expect(mask.reduce((sum, value) => sum + value, 0)).toBe(0);
  expect(1 / 1023).toBeLessThan(1 / 255);
  const signal = new Float64Array(16 ** 2).fill(72.5 / 255);
  const dithered = display.ditherDisplay(signal, 16, 16, 8, mask);
  expect(dithered.reduce((sum, value) => sum + value, 0) / dithered.length).toBeCloseTo(signal[0]!, 13);
  expect(Math.abs(display.quantizeDisplay(.1234, 10) - .1234)).toBeLessThan(.0005);
  expect(display.nativeContrast(500, display.lcdEmission_nits([0, 0, 0], 500)[0])).toBe(1000);
  expect(display.oledEmission_nits([0, 0, 0], 500, .5)).toEqual([0, 0, 0]);
  expect(display.subpixelLayout('pentile-diamond', 0, 0).map(sample => sample.channel)).toEqual(['g', 'r']);
  expect(display.subpixelLayout('pentile-diamond', 1, 0).map(sample => sample.channel)).toEqual(['g', 'b']);
  expect(display.subpixelLayout('rgb-stripe', 0, 0).map(sample => sample.channel)).toEqual(['r', 'g', 'b']);
  const gates = Array.from({ length: 100 }, (_, i) => display.pwmGate((i + .5) / 24000, 240, .25));
  const average_nits = gates.reduce((sum, gate) => sum + display.oledEmission_nits([1, 1, 1], 400, .25, gate)[0], 0) / 100;
  expect(average_nits).toBe(display.oledEmission_nits([1, 1, 1], 400, .25)[0]);
});
