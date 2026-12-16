import { bayerChannel, checkRaster, clamp } from './bayer.ts';
import type { BayerLevels } from './bayer.ts';

export const LSC_COLS = 17;
export const LSC_ROWS = 13;
export type LscMesh = readonly [ArrayLike<number>, ArrayLike<number>, ArrayLike<number>, ArrayLike<number>];

/** RGBA32F texture upload in RGGB phase order. */
export function packLscMesh(mesh: LscMesh): Float32Array<ArrayBuffer> {
  const cells = LSC_COLS * LSC_ROWS;
  if (mesh.some(plane => plane.length !== cells)) throw new RangeError('LSC_MESH_SHAPE');
  return Float32Array.from({ length: 4 * cells }, (_, i) => mesh[i % 4]![Math.floor(i / 4)]!);
}

export function bilinearGain(corners: BayerLevels, u: number, v: number): number {
  const [a, b, c, d] = corners;
  return (1 - v) * ((1 - u) * a + u * b) + v * ((1 - u) * c + u * d);
}

export function meshCoordinates(x_px: number, y_px: number, w_px: number, h_px: number) {
  return {
    u: clamp(x_px / Math.max(1, w_px - 1)) * (LSC_COLS - 1),
    v: clamp(y_px / Math.max(1, h_px - 1)) * (LSC_ROWS - 1),
  };
}

export function meshGain(
  mesh: ArrayLike<number>, x_px: number, y_px: number, w_px: number, h_px: number,
): number {
  if (mesh.length !== LSC_COLS * LSC_ROWS) throw new RangeError('LSC_MESH_SHAPE');
  const { u, v } = meshCoordinates(x_px, y_px, w_px, h_px);
  const x = Math.min(Math.floor(u), LSC_COLS - 2);
  const y = Math.min(Math.floor(v), LSC_ROWS - 2);
  const i = y * LSC_COLS + x;
  return bilinearGain([mesh[i]!, mesh[i + 1]!, mesh[i + LSC_COLS]!, mesh[i + LSC_COLS + 1]!], u - x, v - y);
}

export function correctLensShading(
  raw: ArrayLike<number>, w_px: number, h_px: number, mesh: LscMesh,
): Float64Array {
  checkRaster(raw, w_px, h_px);
  return Float64Array.from(raw, (value, i) => {
    const x = i % w_px;
    const y = Math.floor(i / w_px);
    return value * meshGain(mesh[bayerChannel(x, y)], x, y, w_px, h_px);
  });
}

export function cornerNoiseSigma(mesh: LscMesh, sigma: BayerLevels) {
  const indices = [0, LSC_COLS - 1, (LSC_ROWS - 1) * LSC_COLS, LSC_COLS * LSC_ROWS - 1];
  return indices.map(i => mesh.map((channel, c) => Math.abs(channel[i]!) * sigma[c]!));
}

/** Population standard deviations in TL, TR, BL, BR corner windows. */
export function measureCornerSigma(samples: ArrayLike<number>, w_px: number, h_px: number, size_px: number) {
  checkRaster(samples, w_px, h_px);
  if (!Number.isInteger(size_px) || size_px < 1) throw new RangeError('CORNER_SIZE');
  const w = Math.min(size_px, w_px);
  const h = Math.min(size_px, h_px);
  return [[0, 0], [w_px - w, 0], [0, h_px - h], [w_px - w, h_px - h]].map(([x, y]) => {
    let mean = 0;
    let varianceSum = 0;
    let count = 0;
    for (let j = y!; j < y! + h; j++) {
      for (let i = x!; i < x! + w; i++) {
        const value = samples[j * w_px + i]!;
        const delta = value - mean;
        mean += delta / ++count;
        varianceSum += delta * (value - mean);
      }
    }
    return Math.sqrt(Math.max(0, varianceSum / count));
  });
}
