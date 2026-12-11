import { clamp, mapRgb } from './bayer.ts';
import type { Rgb } from './bayer.ts';

export type Matrix3 = readonly [Rgb, Rgb, Rgb];
type Xy = readonly [number, number];

export const WHITE_D50: Rgb = [0.96422, 1, 0.82521];
export const WHITE_D65: Rgb = [0.95047, 1, 1.08883];
export const WHITE_D60: Rgb = xyToXyz([0.32168, 0.33767]);

export function xyToXyz([x, y]: Xy): Rgb {
  return [x / y, 1, (1 - x - y) / y];
}

const dot = (a: Rgb, b: Rgb): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const sum = (a: Rgb) => dot(a, [1, 1, 1]);

export const multiplyMatrixVector = (m: Matrix3, v: Rgb): Rgb =>
  [dot(m[0], v), dot(m[1], v), dot(m[2], v)];

export const transposeMatrix = (m: Matrix3): Matrix3 =>
  [[m[0][0], m[1][0], m[2][0]], [m[0][1], m[1][1], m[2][1]], [m[0][2], m[1][2], m[2][2]]];

export function multiplyMatrices(a: Matrix3, b: Matrix3): Matrix3 {
  const columns = transposeMatrix(b);
  return [multiplyMatrixVector(columns, a[0]), multiplyMatrixVector(columns, a[1]), multiplyMatrixVector(columns, a[2])];
}

const cross = (a: Rgb, b: Rgb): Rgb =>
  [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];

export function invertMatrix(m: Matrix3): Matrix3 {
  const v = cross(m[1], m[2]);
  const determinant = dot(m[0], v);
  if (!Number.isFinite(determinant) || !determinant) throw new RangeError('MATRIX_SINGULAR');
  const scale = (x: number) => x / determinant;
  return transposeMatrix([mapRgb(v, scale), mapRgb(cross(m[2], m[0]), scale), mapRgb(cross(m[0], m[1]), scale)]);
}

export const BRADFORD: Matrix3 = [
  [0.8951, 0.2664, -0.1614], [-0.7502, 1.7135, 0.0367], [0.0389, -0.0685, 1.0296],
];
const inverseBradford = invertMatrix(BRADFORD);

export function bradfordAdaptation(source: Rgb, destination: Rgb): Matrix3 {
  const src = multiplyMatrixVector(BRADFORD, source);
  const dst = multiplyMatrixVector(BRADFORD, destination);
  const scaleRow = (row: Rgb, i: 0 | 1 | 2) => mapRgb(row, value => value * dst[i] / src[i]);
  return multiplyMatrices(inverseBradford, [scaleRow(BRADFORD[0], 0), scaleRow(BRADFORD[1], 1), scaleRow(BRADFORD[2], 2)]);
}

function colorSpace(r: Xy, g: Xy, b: Xy, white: Rgb) {
  const primaries = transposeMatrix([xyToXyz(r), xyToXyz(g), xyToXyz(b)]);
  const scale = multiplyMatrixVector(invertMatrix(primaries), white);
  const scaled = (row: Rgb) => mapRgb(row, (value, c) => value * scale[c]);
  const toXyz: Matrix3 = [scaled(primaries[0]), scaled(primaries[1]), scaled(primaries[2])];
  return { toXyz, fromXyz: invertMatrix(toXyz), white };
}

const d65 = xyToXyz([0.3127, 0.329]);
export const COLOR_SPACES = {
  srgb: colorSpace([0.64, 0.33], [0.30, 0.60], [0.15, 0.06], d65),
  displayP3: colorSpace([0.68, 0.32], [0.265, 0.69], [0.15, 0.06], d65),
  rec2020: colorSpace([0.708, 0.292], [0.17, 0.797], [0.131, 0.046], d65),
  acescg: colorSpace([0.713, 0.293], [0.165, 0.83], [0.128, 0.044], WHITE_D60),
};

export function dngIlluminantWeight(first_K: number, second_K: number, target_K: number): number {
  if (!(first_K > 0 && second_K > 0 && target_K > 0) || first_K === second_K) throw new RangeError('DNG_ILLUMINANTS');
  return clamp((1 / target_K - 1 / second_K) / (1 / first_K - 1 / second_K));
}

export function interpolateColorMatrix(
  first: Matrix3, second: Matrix3, first_K: number, second_K: number, target_K: number,
): Matrix3 {
  const weight = dngIlluminantWeight(first_K, second_K, target_K);
  const row = (i: 0 | 1 | 2) => mapRgb(second[i], (value, c) => value + weight * (first[i][c] - value));
  return [row(0), row(1), row(2)];
}

export function dngForwardMatrix(xyzToCamera: Matrix3, asShotNeutral: Rgb): Matrix3 {
  const toXyz = invertMatrix(xyzToCamera);
  const scene = multiplyMatrixVector(toXyz, asShotNeutral);
  const y = scene[1];
  if (!(y > 0)) throw new RangeError('DNG_SCENE_WHITE');
  const sceneWhite = mapRgb(scene, value => value / y);
  const unbalance = (row: Rgb) => mapRgb(row, (value, c) => value * asShotNeutral[c] / y);
  return multiplyMatrices(bradfordAdaptation(sceneWhite, WHITE_D50),
    [unbalance(toXyz[0]), unbalance(toXyz[1]), unbalance(toXyz[2])]);
}

export function forwardMatrixToCcm(forward: Matrix3, space: keyof typeof COLOR_SPACES = 'srgb'): Matrix3 {
  const target = COLOR_SPACES[space];
  return normalizeCcmRows(multiplyMatrices(target.fromXyz,
    multiplyMatrices(bradfordAdaptation(WHITE_D50, target.white), forward)));
}

export function normalizeCcmRows(m: Matrix3): Matrix3 {
  const normalize = (row: Rgb) => {
    const total = sum(row);
    if (!total) throw new RangeError('CCM_ZERO_ROW');
    return mapRgb(row, value => value / total);
  };
  return [normalize(m[0]), normalize(m[1]), normalize(m[2])];
}

export const ccmNoiseVarianceGain = (m: Matrix3): Rgb =>
  [dot(m[0], m[0]), dot(m[1], m[1]), dot(m[2], m[2])];
