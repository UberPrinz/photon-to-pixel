import { checkRaster, clamp } from '../isp/bayer.ts';
import type { Rgb } from '../isp/bayer.ts';

export type YcbcrStandard = 'bt601' | 'bt709';
export type ChromaSampling = '444' | '422' | '420';
const weights = { bt601: [0.299, 0.114], bt709: [0.2126, 0.0722] } as const;

export function rgbToYcbcr_DN([r, g, b]: Rgb, standard: YcbcrStandard = 'bt601'): Rgb {
  const [kr, kb] = weights[standard];
  const y = kr * r + (1 - kr - kb) * g + kb * b;
  return [y, 128 + (b - y) / (2 * (1 - kb)), 128 + (r - y) / (2 * (1 - kr))];
}

export function ycbcrToRgb_DN([y, cb, cr]: Rgb, standard: YcbcrStandard = 'bt601'): Rgb {
  const [kr, kb] = weights[standard];
  const r = y + 2 * (1 - kr) * (cr - 128);
  const b = y + 2 * (1 - kb) * (cb - 128);
  return [r, (y - kr * r - kb * b) / (1 - kr - kb), b];
}

export interface ChromaPlanes {
  w_px: number;
  h_px: number;
  sampling: ChromaSampling;
  y: Float64Array;
  cb: Float64Array;
  cr: Float64Array;
}

const samplingFactors = (sampling: ChromaSampling) => [sampling === '444' ? 1 : 2, sampling === '420' ? 2 : 1] as const;

export function subsampleChroma(
  ycbcr_DN: ArrayLike<number>, w_px: number, h_px: number, sampling: ChromaSampling,
): ChromaPlanes {
  checkRaster(ycbcr_DN, w_px, h_px, 3);
  const [sx, sy] = samplingFactors(sampling);
  const cw = Math.ceil(w_px / sx);
  const ch = Math.ceil(h_px / sy);
  const y = new Float64Array(w_px * h_px);
  const cb = new Float64Array(cw * ch);
  const cr = new Float64Array(cw * ch);
  const counts = new Float64Array(cw * ch);
  for (let row = 0; row < h_px; row++) {
    for (let col = 0; col < w_px; col++) {
      const i = row * w_px + col;
      const j = Math.floor(row / sy) * cw + Math.floor(col / sx);
      y[i] = ycbcr_DN[3 * i]!;
      cb[j] = cb[j]! + ycbcr_DN[3 * i + 1]!;
      cr[j] = cr[j]! + ycbcr_DN[3 * i + 2]!;
      counts[j] = counts[j]! + 1;
    }
  }
  for (let j = 0; j < counts.length; j++) {
    cb[j] = cb[j]! / counts[j]!;
    cr[j] = cr[j]! / counts[j]!;
  }
  return { w_px, h_px, sampling, y, cb, cr };
}

export function restoreChroma(planes: ChromaPlanes, method: 'nearest' | 'bilinear' = 'bilinear'): Float64Array {
  const { w_px, h_px, sampling, y, cb, cr } = planes;
  const [sx, sy] = samplingFactors(sampling);
  const cw = Math.ceil(w_px / sx);
  const ch = Math.ceil(h_px / sy);
  checkRaster(y, w_px, h_px);
  checkRaster(cb, cw, ch);
  checkRaster(cr, cw, ch);
  const out = new Float64Array(y.length * 3);
  for (let i = 0; i < y.length; i++) {
    const x = i % w_px;
    const row = Math.floor(i / w_px);
    const u = clamp((x + 0.5) / sx - 0.5, 0, cw - 1);
    const v = clamp((row + 0.5) / sy - 0.5, 0, ch - 1);
    const x0 = Math.floor(u), y0 = Math.floor(v);
    const x1 = Math.min(x0 + 1, cw - 1), y1 = Math.min(y0 + 1, ch - 1);
    const fx = u - x0, fy = v - y0;
    const sample = (plane: Float64Array) => {
      if (method === 'nearest') return plane[Math.floor(row / sy) * cw + Math.floor(x / sx)]!;
      return (1 - fy) * ((1 - fx) * plane[y0 * cw + x0]! + fx * plane[y0 * cw + x1]!)
        + fy * ((1 - fx) * plane[y1 * cw + x0]! + fx * plane[y1 * cw + x1]!);
    };
    out[3 * i] = y[i]!;
    out[3 * i + 1] = sample(cb);
    out[3 * i + 2] = sample(cr);
  }
  return out;
}
