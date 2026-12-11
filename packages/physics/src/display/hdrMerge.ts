import { checkRaster, clamp } from '../isp/bayer.ts';
import { transformFft2d } from '../isp/fft2d.ts';
import type { ComplexSpectrum } from '../isp/fft2d.ts';

export const HDR_TILE_SIZE_px = 16;
const tileSize = HDR_TILE_SIZE_px;
const area = tileSize ** 2;
const kr = 0.2126, kg = 0.7152, kb = 0.0722;
const window1d = Float64Array.from({ length: tileSize }, (_, i) => 0.5 - 0.5 * Math.cos(2 * Math.PI * (i + 0.5) / tileSize));
const window2d = Float64Array.from({ length: area }, (_, i) => window1d[i % tileSize]! * window1d[Math.floor(i / tileSize)]!);

export function computeHdrTileGrid(width: number, height: number, tileSize = HDR_TILE_SIZE_px) {
  if (![width, height, tileSize].every(value => Number.isSafeInteger(value) && value > 0) || tileSize % 2 !== 0) {
    throw new RangeError('HDR_TILE_GRID');
  }
  const stride_px = tileSize / 2;
  const columns = Math.ceil(width / stride_px) + 1;
  const rows = Math.ceil(height / stride_px) + 1;
  return { columns, rows, stride_px, origin_px: -stride_px, tileCount: columns * rows };
}

export interface TileShift {
  dx_px: number;
  dy_px: number;
}

interface FftTileFrame {
  spectra: readonly ComplexSpectrum[];
  /** For Y fusion, residual luma and chroma planes in aligned tile order. */
  y?: Float64Array;
  cb?: Float64Array;
  cr?: Float64Array;
}

export interface FftBurstCache {
  readonly w_px: number;
  readonly h_px: number;
  readonly channels: 1 | 3;
  readonly mode: 'y' | 'rgb';
  readonly frameCount: number;
  readonly tiles: readonly {
    x_px: number;
    y_px: number;
    shifts: readonly TileShift[];
    frames: readonly FftTileFrame[];
  }[];
}

export function wienerShrinkage(differencePower: number, noiseVariance: number, c = 8): number {
  return differencePower === 0 ? 0 : differencePower / (differencePower + c * noiseVariance);
}

function pixelIndex(x: number, y: number, w: number, h: number): number {
  return clamp(y, 0, h - 1) * w + clamp(x, 0, w - 1);
}

function bilinearAt(
  samples: ArrayLike<number>, w: number, h: number, x: number, y: number, channel = 0, channels = 1,
): number {
  x = clamp(x, 0, w - 1);
  y = clamp(y, 0, h - 1);
  const x0 = Math.floor(x), y0 = Math.floor(y);
  const a = (y0 * w + x0) * channels + channel;
  const b = x0 + 1 < w ? a + channels : a;
  const vertical = y0 + 1 < h ? w * channels : 0;
  const u = x - x0, v = y - y0;
  const top = samples[a]! + u * (samples[b]! - samples[a]!);
  const bottom = samples[a + vertical]! + u * (samples[b + vertical]! - samples[a + vertical]!);
  return top + v * (bottom - top);
}

interface AlignmentLevel {
  samples: Float64Array;
  w: number;
  h: number;
}

/** Anti-aliased 2× reductions used only for alignment. */
function pyramid(samples: Float64Array, w: number, h: number): readonly AlignmentLevel[] {
  const levels: AlignmentLevel[] = [{ samples, w, h }];
  for (let level = 1; level <= 2; level++) {
    const source = levels[level - 1]!;
    const w = Math.ceil(source.w / 2), h = Math.ceil(source.h / 2);
    const samples = Float64Array.from({ length: w * h }, (_, i) => {
      const x = 2 * (i % w), y = 2 * Math.floor(i / w);
      const ix = Math.min(x + 1, source.w - 1), iy = Math.min(y + 1, source.h - 1);
      return (source.samples[y * source.w + x]! + source.samples[y * source.w + ix]!
        + source.samples[iy * source.w + x]! + source.samples[iy * source.w + ix]!) / 4;
    });
    levels.push({ samples, w, h });
  }
  return levels;
}

function matchTile(
  reference: readonly AlignmentLevel[], alternate: readonly AlignmentLevel[], x_px: number, y_px: number,
  searchRadius_px: number, subpixel: boolean,
): TileShift {
  if (searchRadius_px === 0) return { dx_px: 0, dy_px: 0 };
  let dx = 0, dy = 0;
  let refineX = 0, refineY = 0;
  for (let level = reference.length - 1; level >= 0; level--) {
    const scale = 2 ** level;
    const tile = tileSize / scale;
    const ref = reference[level]!;
    const alt = alternate[level]!;
    const x0 = Math.floor(x_px / scale), y0 = Math.floor(y_px / scale);
    const xmin = Math.max(0, x0), ymin = Math.max(0, y0);
    const xmax = Math.min(ref.w, x0 + tile), ymax = Math.min(ref.h, y0 + tile);
    const limit = Math.ceil(searchRadius_px / scale);
    dx *= 2;
    dy *= 2;
    const radius = level === reference.length - 1 ? limit : 2;
    const cost = (ux: number, uy: number) => {
      let sum = 0;
      for (let y = ymin; y < ymax; y++) {
        for (let x = xmin; x < xmax; x++) {
          const delta = ref.samples[y * ref.w + x]! - alt.samples[pixelIndex(x + ux, y + uy, alt.w, alt.h)]!;
          sum += level === 0 ? Math.abs(delta) : delta * delta;
        }
      }
      return sum;
    };
    let bestCost = Infinity;
    let bestX = dx, bestY = dy;
    for (let iy = Math.max(-limit, dy - radius); iy <= Math.min(limit, dy + radius); iy++) {
      for (let ix = Math.max(-limit, dx - radius); ix <= Math.min(limit, dx + radius); ix++) {
        const error = cost(ix, iy);
        if (error < bestCost || (error === bestCost && ix * ix + iy * iy < bestX * bestX + bestY * bestY)) {
          bestCost = error;
          bestX = ix;
          bestY = iy;
        }
      }
    }
    dx = bestX;
    dy = bestY;
    if (level === 0 && subpixel) {
      const vertex = (a: number, mid: number, b: number) => {
        const curvature = a + b - 2 * mid;
        return curvature > 1e-12 ? clamp((a - b) / (2 * curvature), -0.5, 0.5) : 0;
      };
      if (Math.abs(dx) < limit) refineX = vertex(cost(dx - 1, dy), bestCost, cost(dx + 1, dy));
      if (Math.abs(dy) < limit) refineY = vertex(cost(dx, dy - 1), bestCost, cost(dx, dy + 1));
    }
  }
  return { dx_px: dx + refineX, dy_px: dy + refineY };
}

export interface BurstPreparation {
  channels?: 1 | 3;
  mode?: 'y' | 'rgb';
  searchRadius_px?: number;
  subpixel?: boolean;
}

export function prepareFftBurst(
  frames: readonly ArrayLike<number>[], w_px: number, h_px: number,
  { channels = 3, mode = 'y', searchRadius_px = 4, subpixel = true }: BurstPreparation = {},
): FftBurstCache {
  if (!frames.length || !Number.isInteger(searchRadius_px) || searchRadius_px < 0
      || (mode === 'rgb' && channels !== 3)) throw new RangeError('BURST_PARAMS');
  const pyramids = frames.map(samples => {
    checkRaster(samples, w_px, h_px, channels);
    const y = channels === 1 ? Float64Array.from(samples) : Float64Array.from({ length: w_px * h_px }, (_, i) =>
      kr * samples[3 * i]! + kg * samples[3 * i + 1]! + kb * samples[3 * i + 2]!);
    return pyramid(y, w_px, h_px);
  });
  const tiles: FftBurstCache['tiles'][number][] = [];
  const grid = computeHdrTileGrid(w_px, h_px);
  for (let row = 0; row < grid.rows; row++) {
    const y = grid.origin_px + row * grid.stride_px;
    for (let col = 0; col < grid.columns; col++) {
      const x = grid.origin_px + col * grid.stride_px;
      const shifts = pyramids.map((levels, i) =>
        i === 0 ? { dx_px: 0, dy_px: 0 } : matchTile(pyramids[0]!, levels, x, y, searchRadius_px, subpixel));
      const tileFrames = frames.map((frame, f): FftTileFrame => {
        const { dx_px, dy_px } = shifts[f]!;
        const spectralChannels = mode === 'rgb' ? 3 : 1;
        const spectra = Array.from({ length: spectralChannels }, (): ComplexSpectrum =>
          ({ re: new Float64Array(area), im: new Float64Array(area) }));
        const chroma = mode === 'y' && channels === 3
          ? { y: new Float64Array(area), cb: new Float64Array(area), cr: new Float64Array(area) } : undefined;
        for (let i = 0; i < area; i++) {
          const u = x + i % tileSize + dx_px;
          const v = y + Math.floor(i / tileSize) + dy_px;
          if (mode === 'rgb') {
            for (let c = 0; c < 3; c++) spectra[c]!.re[i] = bilinearAt(frame, w_px, h_px, u, v, c, 3);
          } else {
            const value = bilinearAt(pyramids[f]![0]!.samples, w_px, h_px, u, v);
            spectra[0]!.re[i] = value;
            if (chroma) {
              chroma.y[i] = value;
              chroma.cb[i] = (bilinearAt(frame, w_px, h_px, u, v, 2, 3) - value) / (2 * (1 - kb));
              chroma.cr[i] = (bilinearAt(frame, w_px, h_px, u, v, 0, 3) - value) / (2 * (1 - kr));
            }
          }
        }
        for (const spectrum of spectra) transformFft2d(spectrum, tileSize, tileSize);
        return { spectra, ...chroma };
      });
      tiles.push({ x_px: x, y_px: y, shifts, frames: tileFrames });
    }
  }
  return { w_px, h_px, channels, mode, frameCount: frames.length, tiles };
}

export interface BurstFusion {
  c?: number;
  sigma?: number;
  /** Shot-noise slope in normalized linear light, with sigma as the read-noise floor. */
  noiseSlope?: number;
  scale?: 1 | 2;
}

export interface BurstFusionResult<Pixels extends Float32Array | Float64Array> {
  pixels: Pixels;
  w_px: number;
  h_px: number;
  channels: 1 | 3;
  tileCount: number;
}

export function fuseFftBurst(cache: FftBurstCache, options?: BurstFusion): BurstFusionResult<Float64Array<ArrayBuffer>>;
export function fuseFftBurst(
  cache: FftBurstCache, options: BurstFusion, output: Float32Array<ArrayBuffer>,
): BurstFusionResult<Float32Array<ArrayBuffer>>;
export function fuseFftBurst(
  cache: FftBurstCache, { c = 8, sigma = 0.02, noiseSlope = 0, scale = 1 }: BurstFusion = {},
  output?: Float32Array<ArrayBuffer>,
) {
  if (!(c >= 0 && sigma >= 0 && noiseSlope >= 0) || (scale !== 1 && scale !== 2)) throw new RangeError('WIENER_PARAMS');
  const { w_px, h_px, channels, mode, frameCount } = cache;
  const w = w_px * scale, h = h_px * scale;
  const outputLength = w * h * channels;
  if (output && output.length !== outputLength) throw new RangeError('HDR_OUTPUT_SHAPE');
  const pixels = new Float64Array(w_px * h_px * channels);
  const spectralChannels = mode === 'rgb' ? 3 : 1;
  const merged = Array.from({ length: spectralChannels }, (): ComplexSpectrum =>
    ({ re: new Float64Array(area), im: new Float64Array(area) }));
  for (const tile of cache.tiles) {
    const reference = tile.frames[0]!;
    const dc = reference.spectra[0]!.re[0]!;
    const meanY = (mode === 'y' ? dc : kr * dc
      + kg * reference.spectra[1]!.re[0]! + kb * reference.spectra[2]!.re[0]!) / area;
    const noise = c * (sigma ** 2 + noiseSlope * Math.max(0, meanY));
    const spectralNoise = noise * area;
    for (let channel = 0; channel < spectralChannels; channel++) {
      const target = merged[channel]!;
      const ref = reference.spectra[channel]!;
      target.re.set(ref.re);
      target.im.set(ref.im);
      for (let f = 1; f < frameCount; f++) {
        const spec = tile.frames[f]!.spectra[channel]!;
        for (let i = 0; i < area; i++) {
          const dr = spec.re[i]! - ref.re[i]!;
          const di = spec.im[i]! - ref.im[i]!;
          const power = dr * dr + di * di;
          const include = power === 0 ? 1 : spectralNoise / (power + spectralNoise);
          target.re[i] = target.re[i]! + ref.re[i]! + include * dr;
          target.im[i] = target.im[i]! + ref.im[i]! + include * di;
        }
      }
      transformFft2d(target, tileSize, tileSize, true);
    }
    for (let j = 0; j < tileSize; j++) {
      const y = tile.y_px + j;
      if (y < 0 || y >= h_px) continue;
      for (let i = 0; i < tileSize; i++) {
        const x = tile.x_px + i;
        if (x < 0 || x >= w_px) continue;
        const sample = j * tileSize + i;
        const dst = (y * w_px + x) * channels;
        const k = window2d[sample]! / frameCount;
        if (mode === 'rgb' || channels === 1) {
          for (let ch = 0; ch < channels; ch++) pixels[dst + ch] = pixels[dst + ch]! + k * merged[ch]!.re[sample]!;
        } else {
          let cb = reference.cb![sample]!;
          let cr = reference.cr![sample]!;
          for (let f = 1; f < frameCount; f++) {
            const frame = tile.frames[f]!;
            const power = (frame.y![sample]! - reference.y![sample]!) ** 2;
            const include = power === 0 ? 1 : noise / (power + noise);
            cb += reference.cb![sample]! + include * (frame.cb![sample]! - reference.cb![sample]!);
            cr += reference.cr![sample]! + include * (frame.cr![sample]! - reference.cr![sample]!);
          }
          const luma = merged[0]!.re[sample]!;
          const r = 2 * (1 - kr) * cr;
          const b = 2 * (1 - kb) * cb;
          pixels[dst] = pixels[dst]! + k * (luma + r);
          pixels[dst + 1] = pixels[dst + 1]! + k * (luma - (kr * r + kb * b) / kg);
          pixels[dst + 2] = pixels[dst + 2]! + k * (luma + b);
        }
      }
    }
  }
  const result = { w_px: w, h_px: h, channels, tileCount: cache.tiles.length };
  if (scale === 1) {
    output?.set(pixels);
    return { ...result, pixels: output ?? pixels };
  }
  const enlarged = output ?? new Float64Array(outputLength);
  for (let i = 0; i < enlarged.length; i++) {
    const j = Math.floor(i / channels);
    enlarged[i] = bilinearAt(pixels, w_px, h_px, (j % w + 0.5) / scale - 0.5,
      (Math.floor(j / w) + 0.5) / scale - 0.5, i % channels, channels);
  }
  return { ...result, pixels: enlarged };
}
