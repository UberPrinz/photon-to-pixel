import { checkRaster, clamp } from '../isp/bayer.ts';
import { restoreChroma, rgbToYcbcr_DN, subsampleChroma, ycbcrToRgb_DN } from './ycbcrSubsample.ts';
import type { ChromaSampling } from './ycbcrSubsample.ts';

export const JPEG_LUMINANCE_ANNEX_K = [
  16, 11, 10, 16, 24, 40, 51, 61,
  12, 12, 14, 19, 26, 58, 60, 55,
  14, 13, 16, 24, 40, 57, 69, 56,
  14, 17, 22, 29, 51, 87, 80, 62,
  18, 22, 37, 56, 68, 109, 103, 77,
  24, 35, 55, 64, 81, 104, 113, 92,
  49, 64, 78, 87, 103, 121, 120, 101,
  72, 92, 95, 98, 112, 100, 103, 99,
] as const;

export const JPEG_CHROMINANCE_ANNEX_K = [
  17, 18, 24, 47, 99, 99, 99, 99,
  18, 21, 26, 66, 99, 99, 99, 99,
  24, 26, 56, 99, 99, 99, 99, 99,
  47, 66, 99, 99, 99, 99, 99, 99,
  99, 99, 99, 99, 99, 99, 99, 99,
  99, 99, 99, 99, 99, 99, 99, 99,
  99, 99, 99, 99, 99, 99, 99, 99,
  99, 99, 99, 99, 99, 99, 99, 99,
] as const;

const basis = Float64Array.from({ length: 64 }, (_, i) => {
  const frequency = i >> 3;
  return frequency === 0 ? Math.sqrt(1 / 8) : 0.5 * Math.cos((2 * (i & 7) + 1) * frequency * Math.PI / 16);
});

export function jpegBasis(u: number, v: number): Float64Array {
  if (![u, v].every(k => Number.isInteger(k) && k >= 0 && k < 8)) throw new RangeError('JPEG_BASIS');
  return Float64Array.from({ length: 64 }, (_, i) => basis[8 * u + (i >> 3)]! * basis[8 * v + (i & 7)]!);
}

function transformBlock(
  input: ArrayLike<number>, output: Float64Array, work: Float64Array, inverse: boolean,
): void {
  for (let row = 0; row < 8; row++) {
    for (let col = 0; col < 8; col++) {
      let sum = 0;
      for (let k = 0; k < 8; k++) {
        sum += (input[row * 8 + k]! - (inverse ? 0 : 128))
          * basis[inverse ? k * 8 + col : col * 8 + k]!;
      }
      work[row * 8 + col] = sum;
    }
  }
  for (let row = 0; row < 8; row++) {
    for (let col = 0; col < 8; col++) {
      let sum = 0;
      for (let k = 0; k < 8; k++) sum += basis[inverse ? k * 8 + row : row * 8 + k]! * work[k * 8 + col]!;
      output[row * 8 + col] = sum + (inverse ? 128 : 0);
    }
  }
}

export function jpegDct(raw_DN: ArrayLike<number>): Float64Array {
  checkRaster(raw_DN, 8, 8);
  const coefficients = new Float64Array(64);
  transformBlock(raw_DN, coefficients, new Float64Array(64), false);
  return coefficients;
}

export function jpegIdct(coefficients_DN: ArrayLike<number>): Float64Array {
  checkRaster(coefficients_DN, 8, 8);
  const reconstructed = new Float64Array(64);
  transformBlock(coefficients_DN, reconstructed, new Float64Array(64), true);
  return reconstructed;
}

export function jpegQualityScale(quality: number): number {
  if (!Number.isInteger(quality) || quality < 1 || quality > 100) throw new RangeError('JPEG_QUALITY');
  // IJG integer division for qualities below 50.
  return quality < 50 ? Math.floor(5000 / quality) : 200 - 2 * quality;
}

export function jpegQuantizationTable(quality: number, chroma = false): Uint8Array {
  const scale = jpegQualityScale(quality);
  return Uint8Array.from(chroma ? JPEG_CHROMINANCE_ANNEX_K : JPEG_LUMINANCE_ANNEX_K,
    value => clamp(Math.floor((value * scale + 50) / 100), 1, 255));
}

const roundSigned = (value: number): number => value < 0 ? -Math.round(-value) || 0 : Math.round(value);

export function quantizeDct(coefficients_DN: ArrayLike<number>, table: ArrayLike<number>): Int16Array {
  checkRaster(coefficients_DN, 8, 8);
  checkRaster(table, 8, 8);
  return Int16Array.from(coefficients_DN, (value, i) => roundSigned(value / table[i]!));
}

export const JPEG_ZIGZAG: readonly number[] = Array.from({ length: 64 }, (_, i) => i)
  .sort((a, b) => {
    const sumA = (a & 7) + (a >> 3);
    const sumB = (b & 7) + (b >> 3);
    return sumA - sumB || (sumA & 1 ? a - b : b - a);
  });

export function jpegZigzag(coefficients: ArrayLike<number>) {
  checkRaster(coefficients, 8, 8);
  const sequence = JPEG_ZIGZAG.map(i => coefficients[i]!);
  return { sequence, eob: sequence.findLastIndex(value => value !== 0),
    zeros: sequence.filter(value => value === 0).length };
}

export function jpegQualityMetrics(source_DN: ArrayLike<number>, reconstructed_DN: ArrayLike<number>) {
  if (!source_DN.length || source_DN.length !== reconstructed_DN.length) throw new RangeError('JPEG_METRIC_SHAPE');
  let squared = 0;
  for (let i = 0; i < source_DN.length; i++) squared += (source_DN[i]! - reconstructed_DN[i]!) ** 2;
  const rmse_DN = Math.sqrt(squared / source_DN.length);
  return { rmse_DN, psnr_dB: 20 * Math.log10(255 / rmse_DN) };
}

export function jpegBlockDiscontinuity_DN(source_DN: ArrayLike<number>, w_px: number, h_px: number): number {
  checkRaster(source_DN, w_px, h_px);
  let sum = 0;
  let count = 0;
  for (let y = 0; y < h_px; y++) {
    for (let x = 0; x < w_px; x++) {
      const i = y * w_px + x;
      if (x > 0 && x % 8 === 0) {
        sum += Math.abs(source_DN[i]! - source_DN[i - 1]!);
        count++;
      }
      if (y > 0 && y % 8 === 0) {
        sum += Math.abs(source_DN[i]! - source_DN[i - w_px]!);
        count++;
      }
    }
  }
  return count ? sum / count : 0;
}

export function reconstructJpegPlane(
  source_DN: ArrayLike<number>, w_px: number, h_px: number, quality: number, chroma = false,
) {
  checkRaster(source_DN, w_px, h_px);
  const table = jpegQuantizationTable(quality, chroma);
  const out = new Uint8ClampedArray(source_DN.length);
  const block = new Float64Array(64);
  const work = new Float64Array(64);
  const coefficients = new Float64Array(64);
  let zeros = 0;
  let blocks = 0;
  for (let y = 0; y < h_px; y += 8) {
    for (let x = 0; x < w_px; x += 8) {
      blocks++;
      for (let i = 0; i < 64; i++) {
        const row = Math.min(y + (i >> 3), h_px - 1);
        const col = Math.min(x + (i & 7), w_px - 1);
        block[i] = source_DN[row * w_px + col]!;
      }
      transformBlock(block, coefficients, work, false);
      for (let i = 0; i < 64; i++) {
        const quantized = roundSigned(coefficients[i]! / table[i]!);
        zeros += Number(quantized === 0);
        coefficients[i] = quantized * table[i]!;
      }
      transformBlock(coefficients, block, work, true);
      for (let row = 0; row < Math.min(8, h_px - y); row++) {
        for (let col = 0; col < Math.min(8, w_px - x); col++) {
          out[(y + row) * w_px + x + col] = Math.round(block[row * 8 + col]!);
        }
      }
    }
  }
  return { pixels: out, zeros, blocks, ...jpegQualityMetrics(source_DN, out),
    blocking_DN: jpegBlockDiscontinuity_DN(out, w_px, h_px) - jpegBlockDiscontinuity_DN(source_DN, w_px, h_px) };
}

export function reconstructJpegRgb(
  rgb_DN: ArrayLike<number>, w_px: number, h_px: number, quality: number, sampling: ChromaSampling = '420',
) {
  checkRaster(rgb_DN, w_px, h_px, 3);
  const ycbcr = new Float64Array(rgb_DN.length);
  for (let i = 0; i < rgb_DN.length; i += 3) {
    ycbcr.set(rgbToYcbcr_DN([rgb_DN[i]!, rgb_DN[i + 1]!, rgb_DN[i + 2]!]).map(value => clamp(value, 0, 255)), i);
  }
  const original = subsampleChroma(ycbcr, w_px, h_px, sampling);
  const cw = sampling === '444' ? w_px : Math.ceil(w_px / 2);
  const ch = sampling === '420' ? Math.ceil(h_px / 2) : h_px;
  const y = reconstructJpegPlane(original.y, w_px, h_px, quality);
  const cb = reconstructJpegPlane(original.cb, cw, ch, quality, true);
  const cr = reconstructJpegPlane(original.cr, cw, ch, quality, true);
  const restored = restoreChroma({ ...original, y: Float64Array.from(y.pixels),
    cb: Float64Array.from(cb.pixels), cr: Float64Array.from(cr.pixels) });
  const pixels = new Uint8ClampedArray(rgb_DN.length);
  for (let i = 0; i < pixels.length; i += 3) {
    pixels.set(ycbcrToRgb_DN([restored[i]!, restored[i + 1]!, restored[i + 2]!]), i);
  }
  return { pixels, zeros: y.zeros + cb.zeros + cr.zeros, blocks: y.blocks + cb.blocks + cr.blocks,
    ...jpegQualityMetrics(rgb_DN, pixels), blocking_DN: y.blocking_DN };
}
