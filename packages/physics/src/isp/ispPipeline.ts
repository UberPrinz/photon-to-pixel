import { bayerChannel, checkRaster, clamp, mapRgb } from './bayer.ts';
import type { BayerLevels, Rgb } from './bayer.ts';
import { applyMosaicWhiteBalance } from './awb.ts';
import { subtractBlackLevel } from './blc.ts';
import { correctDefects } from './dpc.ts';
import { LSC_COLS, LSC_ROWS, meshGain } from './lsc.ts';
import type { LscMesh } from './lsc.ts';
import { correctGreenImbalance } from './gicAnscombe.ts';
import { demosaic } from './demosaic.ts';
import type { DemosaicMethod } from './demosaic.ts';
import { invertMatrix, multiplyMatrixVector } from './colorMatrix.ts';
import type { Matrix3 } from './colorMatrix.ts';
import { sampleLut3d } from './lut3d.ts';
import type { Lut3d } from './lut3d.ts';
import { agxTonemap, srgbOetf } from '../display/toneMapping.ts';
import { macbethColorChecker } from '../patterns/index.ts';

export interface IspPipelineParams {
  black_DN: BayerLevels;
  white_DN: number;
  defects?: Parameters<typeof correctDefects>[3];
  mesh?: LscMesh;
  greenThreshold?: number;
  wb: Rgb;
  demosaic: DemosaicMethod;
  ccm: Matrix3;
  lut?: Lut3d;
  interpolation?: 'trilinear' | 'tetrahedral';
  tone?: 'srgb' | 'agx';
}

export function encodeIspOutput(rgb: Rgb, tone: IspPipelineParams['tone'] = 'srgb'): Rgb {
  const linear = tone === 'agx' ? agxTonemap(rgb) : rgb;
  return mapRgb(linear, value => srgbOetf(clamp(value)));
}

/** Eight ordered probe readouts. RAW passes operate on the complete neighborhood. */
export function evaluateIspProbe(
  raw_DN: ArrayLike<number>, w_px: number, h_px: number, x_px: number, y_px: number, params: IspPipelineParams,
) {
  if (!Number.isInteger(x_px) || !Number.isInteger(y_px) || x_px < 0 || y_px < 0 || x_px >= w_px || y_px >= h_px) {
    throw new RangeError('ISP_PROBE_COORDINATES');
  }
  checkRaster(raw_DN, w_px, h_px);
  // The widest footprint is Hamilton-Adams (3 px) + GIC (1 px) + DPC (2 px).
  // A phase-aligned origin preserves RGGB and its parity at reflected borders.
  const radius = 6;
  const x0 = Math.max(0, 2 * Math.floor((x_px - radius) / 2));
  const y0 = Math.max(0, 2 * Math.floor((y_px - radius) / 2));
  const w = Math.min(w_px, x_px + radius + 1) - x0;
  const h = Math.min(h_px, y_px + radius + 1) - y0;
  const i = (y_px - y0) * w + x_px - x0;
  const patch = Float64Array.from({ length: w * h }, (_, j) =>
    raw_DN[(y0 + Math.floor(j / w)) * w_px + x0 + j % w]!);
  const staticPixels = (params.defects?.staticPixels ?? []).flatMap(j => {
    const x = j % w_px - x0, y = Math.floor(j / w_px) - y0;
    return x >= 0 && x < w && y >= 0 && y < h ? [y * w + x] : [];
  });
  const black = subtractBlackLevel(patch, w, h, params.black_DN, params.white_DN);
  const defect = correctDefects(black, w, h, { ...params.defects, staticPixels });
  const { mesh } = params;
  const shading = mesh ? defect.map((value, j) => {
    const x = x0 + j % w, y = y0 + Math.floor(j / w);
    return value * meshGain(mesh[bayerChannel(x, y)], x, y, w_px, h_px);
  }) : defect;
  const green = correctGreenImbalance(shading, w, h, params.greenThreshold ?? 0);
  const balanced = applyMosaicWhiteBalance(green, w, h, params.wb);
  const rgb = demosaic(balanced, w, h, params.demosaic);
  const demosaiced: Rgb = [rgb[3 * i]!, rgb[3 * i + 1]!, rgb[3 * i + 2]!];
  const color = multiplyMatrixVector(params.ccm, demosaiced);
  const graded = params.lut ? sampleLut3d(params.lut, color, params.interpolation ?? 'tetrahedral') : color;
  const output = encodeIspOutput(graded, params.tone);
  return { raw_DN: patch[i]!, black: black[i]!, defect: defect[i]!, shading: shading[i]!,
    balanced: balanced[i]!, demosaiced, color, graded, output };
}

/** Upper-left-origin normalized image coordinates to the nearest texel, including the edges. */
export function ispProbePixel(u: number, v: number, w_px: number, h_px: number) {
  return { x_px: clamp(Math.floor(u * w_px), 0, w_px - 1), y_px: clamp(Math.floor(v * h_px), 0, h_px - 1) };
}

const lensGain = (u: number, v: number) => 1 + 1.35 * ((u - 0.5) ** 2 + (v - 0.5) ** 2);
const lensPlane = Float64Array.from({ length: LSC_COLS * LSC_ROWS }, (_, i) =>
  lensGain((i % LSC_COLS) / (LSC_COLS - 1), Math.floor(i / LSC_COLS) / (LSC_ROWS - 1)));

/** RGGB gain planes, in R, Gr, Gb, B order. */
export const SYNTHETIC_ISP_MESH: LscMesh = [lensPlane, lensPlane, lensPlane, lensPlane];

export const SYNTHETIC_ISP_PARAMS = {
  black_DN: [512, 512, 512, 512],
  white_DN: 16383,
  defects: { abs: 0.08, rel: 0.30 },
  mesh: SYNTHETIC_ISP_MESH,
  wb: [1.923, 1, 1.538],
  ccm: [[1.62, -0.48, -0.14], [-0.18, 1.34, -0.16], [-0.04, -0.32, 1.36]],
  demosaic: 'malvar',
  tone: 'agx',
} as const satisfies IspPipelineParams;

/** Builds a native RGGB raster at the requested pass size. Upload raw_DN directly as R32F. */
export function createSyntheticIspRaw(w_px = 1024, h_px = 768) {
  const raw_DN = new Float32Array(w_px * h_px);
  checkRaster(raw_DN, w_px, h_px);
  const { black_DN, white_DN, wb, ccm } = SYNTHETIC_ISP_PARAMS;
  const checker = macbethColorChecker(6, 4);
  const invCcm = invertMatrix(ccm);
  const unbalance = (rgb: Rgb) => mapRgb(multiplyMatrixVector(invCcm, rgb), (value, c) => value / wb[c]);
  const patches = Array.from({ length: 24 }, (_, i) =>
    unbalance([checker[3 * i]!, checker[3 * i + 1]!, checker[3 * i + 2]!]));
  const neutral = unbalance([1, 1, 1]);
  for (let y = 0; y < h_px; y++) {
    const v = y / Math.max(1, h_px - 1);
    const patchY = 4 * ((y + 0.5) / h_px) / 0.75;
    for (let x = 0; x < w_px; x++) {
      const u = x / Math.max(1, w_px - 1);
      const patchX = 6 * (x + 0.5) / w_px;
      const phase = bayerChannel(x, y);
      const channel = phase === 3 ? 2 : phase === 0 ? 0 : 1;
      const bx = patchX % 1, by = patchY % 1;
      const signal = patchY >= 4 ? neutral[channel] * clamp(u, 0.02, 0.95)
        : Math.min(bx, 1 - bx, by, 1 - by) < 0.028 ? 0
          : patches[Math.floor(patchY) * 6 + Math.floor(patchX)]![channel];
      const pedestal = black_DN[phase];
      raw_DN[y * w_px + x] = Math.round(pedestal + (white_DN - pedestal) * clamp(signal / lensGain(u, v)));
    }
  }
  const hotPixels = [[0.25, 0.30], [0.68, 0.52]].map(([u, v]) => {
    const { x_px, y_px } = ispProbePixel(u!, v!, w_px, h_px);
    return (y_px & ~1) * w_px + (x_px & ~1);
  });
  for (const i of hotPixels) raw_DN[i] = Math.round(white_DN * 0.97);
  return { raw_DN, w_px, h_px, hotPixels };
}
