import { bayerChannel, checkRaster, clamp, mapRgb } from './bayer.ts';
import type { BayerLevels, Rgb } from './bayer.ts';
import { applyMosaicWhiteBalance } from './awb.ts';
import { subtractBlackLevel } from './blc.ts';
import { correctDefects } from './dpc.ts';
import { meshGain } from './lsc.ts';
import type { LscMesh } from './lsc.ts';
import { correctGreenImbalance } from './gicAnscombe.ts';
import { demosaic } from './demosaic.ts';
import type { DemosaicMethod } from './demosaic.ts';
import { multiplyMatrixVector } from './colorMatrix.ts';
import type { Matrix3 } from './colorMatrix.ts';
import { sampleLut3d } from './lut3d.ts';
import type { Lut3d } from './lut3d.ts';
import { srgbOetf } from '../display/toneMapping.ts';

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
  const output = mapRgb(graded, value => srgbOetf(clamp(value)));
  return { raw_DN: patch[i]!, black: black[i]!, shading: shading[i]!,
    balanced: balanced[i]!, demosaiced, color, graded, output };
}
