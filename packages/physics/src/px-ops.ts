import type { PixelBuffer, PixelJob, PixelJobRequest, PixelJobResult, PixelOp } from '@ptp/lab-contract/pixel';
import * as optics from './optics/index.ts';
import { averageBlackFrames_DN, histogram } from './isp/blc.ts';
import { estimateIlluminant, whiteBalanceGains } from './isp/awb.ts';
import { checkRaster } from './isp/bayer.ts';
import type { BayerLevels } from './isp/bayer.ts';
import { measureCornerSigma } from './isp/lsc.ts';
import { demosaicSpectrum } from './isp/demosaic.ts';
import type { DemosaicMethod } from './isp/demosaic.ts';
import { fft2dMagnitude } from './isp/fft2d.ts';
import { fuseFftBurst, prepareFftBurst } from './display/hdrMerge.ts';
import type { BurstPreparation, FftBurstCache } from './display/hdrMerge.ts';
import { reconstructJpegPlane, reconstructJpegRgb } from './display/jpegDct.ts';

export interface PixelParams {
  'fft2d.magnitude': Record<never, never>;
  'demosaic.fft': { method?: DemosaicMethod; channel?: 'red' | 'green' | 'blue' | 'luma' };
  'stats.histogram': { bins?: number; min?: number; max?: number };
  'stats.minkowski': { p?: number | 'max'; dark?: number; saturation?: number };
  'stats.cornerSigma': { size_px?: number };
  'blc.average': { bins?: number; min_DN?: number; max_DN?: number; black_DN?: BayerLevels };
  'hdrplus.merge': {
    mode?: 'y' | 'rgb'; searchRadius_px?: number; subpixel?: boolean;
    c?: number; sigma?: number; noiseSlope?: number; outputScale?: 1 | 2;
  };
  'jpeg.image': { quality?: number; sampling?: '444' | '422' | '420' };
  'raytrace.spot': { field_deg?: number; pupilRadius_mm?: number; wavelength_nm?: number; grid?: number };
}

export type TypedPixelJob<Op extends PixelOp = PixelOp> = {
  [K in Op]: Omit<PixelJob, 'op' | 'params'> & { op: K; params?: PixelParams[K] };
}[Op];

type Samples = Float32Array<ArrayBuffer> | Float64Array<ArrayBuffer> | Uint8ClampedArray<ArrayBuffer>;
/** Contiguous row-major samples. rgb and rgba formats have interleaved channels. */
export type PixelFormat = 'f32' | 'f64' | 'u8' | 'rgbf32' | 'rgbf64' | 'rgb8' | 'rgba8' | 'xyf64';

export interface SpotOptics {
  doubleGaussParaxial(wavelength_nm: number): { entranceDiameter_mm: number };
  doubleGaussField(field_deg: number, pupilY_mm: number, wavelength_nm: number, pupilX_mm: number):
    { image_mm: readonly [number, number, number] | null };
}

interface PixelContext {
  inputs?: readonly PixelBuffer[];
  burst?: {
    get(options: BurstPreparation): FftBurstCache | undefined;
    set(options: BurstPreparation, cache: FftBurstCache): void;
  };
  spotOptics?: SpotOptics;
}

class PixelInputError extends Error {}

function fail(code: string): never {
  throw new PixelInputError(code);
}

function decode(input: PixelBuffer) {
  const { buffer, format, w, h } = input;
  const channels = format === 'rgba8' ? 4 : format.startsWith('rgb') ? 3 : 1;
  if (!(buffer instanceof ArrayBuffer) || !Number.isSafeInteger(w) || !Number.isSafeInteger(h) || w < 1 || h < 1) {
    return fail('PIXEL_BUFFER');
  }
  const elements = w * h * channels;
  let data: Samples;
  switch (format) {
    case 'f32':
    case 'rgbf32':
      if (buffer.byteLength !== elements * 4) return fail('PIXEL_BUFFER_LENGTH');
      data = new Float32Array(buffer);
      break;
    case 'f64':
    case 'rgbf64':
      if (buffer.byteLength !== elements * 8) return fail('PIXEL_BUFFER_LENGTH');
      data = new Float64Array(buffer);
      break;
    case 'u8':
    case 'rgb8':
    case 'rgba8':
      if (buffer.byteLength !== elements) return fail('PIXEL_BUFFER_LENGTH');
      data = new Uint8ClampedArray(buffer);
      break;
    default: return fail('PIXEL_BUFFER_FORMAT');
  }
  checkRaster(data, w, h, channels);
  if (!(data instanceof Uint8ClampedArray) && data.some(value => !Number.isFinite(value))) return fail('PIXEL_NONFINITE');
  return { data, w, h, channels };
}

function opticalKernel(): SpotOptics | undefined {
  // M1-A supplies the lens implementation when the two tracks are integrated.
  const kernels = optics as Partial<SpotOptics>;
  if (typeof kernels.doubleGaussParaxial === 'function' && typeof kernels.doubleGaussField === 'function') {
    return kernels as SpotOptics;
  }
}

function spotDiagram(kernel: SpotOptics, field_deg: number, pupilRadius_mm: number, wavelength_nm: number, grid: number) {
  const samples: number[] = [];
  let attempted = 0;
  for (let y = 0; y < grid; y++) {
    for (let x = 0; x < grid; x++) {
      const u = (x + 0.5) / grid * 2 - 1, v = (y + 0.5) / grid * 2 - 1;
      if (u * u + v * v > 1) continue;
      attempted++;
      const { image_mm } = kernel.doubleGaussField(field_deg, v * pupilRadius_mm, wavelength_nm, u * pupilRadius_mm);
      if (image_mm) samples.push(image_mm[0], image_mm[1]);
    }
  }
  const transmitted = samples.length / 2;
  let x = 0, y = 0;
  for (let i = 0; i < samples.length; i += 2) {
    x += samples[i]!;
    y += samples[i + 1]!;
  }
  const centroid_mm = transmitted ? [x / transmitted, y / transmitted] : [0, 0];
  let sumSquared = 0;
  for (let i = 0; i < samples.length; i += 2) {
    sumSquared += (samples[i]! - centroid_mm[0]!) ** 2 + (samples[i + 1]! - centroid_mm[1]!) ** 2;
  }
  return { points: Float64Array.from(samples), attempted, transmitted, centroid_mm,
    rms_mm: transmitted ? Math.sqrt(sumSquared / transmitted) : 0 };
}

/** Synchronous Worker kernel entry point. The optional clock reports elapsed milliseconds. */
export function runPixelJob(job: PixelJob, context: PixelContext = {}, now_ms?: () => number): PixelJobResult {
  const { jobId, labId, op, seq } = job;
  const identity = { jobId, labId, op, seq };
  const start = now_ms?.() ?? 0;
  try {
    const inputs = job.inputs ?? context.inputs ?? [];
    const params = job.params ?? {};
    const outputs: PixelBuffer[] = [];
    const used = new Set(inputs.map(input => input.buffer));
    let scalars: Record<string, number | number[]> | undefined;
    const append = (key: string, values: Samples, w: number, h: number, format: PixelFormat) => {
      const preferred = job.outBuffers?.[outputs.length];
      if (preferred instanceof ArrayBuffer && !used.has(preferred) && preferred.byteLength === values.byteLength) {
        new Uint8Array(preferred).set(new Uint8Array(values.buffer, values.byteOffset, values.byteLength));
        used.add(preferred);
        outputs.push({ key, buffer: preferred, w, h, format });
      } else {
        outputs.push({ key, buffer: values.buffer, w, h, format });
      }
    };
    const number = (name: string, fallback: number, min: number, max = Infinity, integer = false): number => {
      const value = params[name] ?? fallback;
      if (typeof value !== 'number' || (!Number.isFinite(value) && value !== fallback)
          || value < min || value > max || (integer && !Number.isSafeInteger(value))) return fail('PIXEL_PARAM_' + name);
      return value;
    };
    const choice = <const T extends string>(name: string, options: readonly T[]): T => {
      const value = params[name] ?? options[0];
      if (!options.includes(value as T)) return fail('PIXEL_PARAM_' + name);
      return value as T;
    };
    const frames = () => {
      if (!inputs.length) return fail('PIXEL_INPUT_REQUIRED');
      const decoded = inputs.map(decode);
      const first = decoded[0]!;
      if (decoded.some(frame => frame.w !== first.w || frame.h !== first.h || frame.channels !== first.channels)) {
        return fail('PIXEL_BURST_SHAPE');
      }
      return { ...first, frames: decoded.map(frame => frame.data) };
    };
    const input = (channels: number | 'rgb' | 'either') => {
      if (inputs.length !== 1) return fail('PIXEL_SINGLE_INPUT');
      const raster = decode(inputs[0]!);
      if (channels === 'rgb' ? raster.channels < 3 : channels === 'either' ? false : raster.channels !== channels) {
        return fail('PIXEL_CHANNELS');
      }
      return raster;
    };
    const packedRgb = (raster: ReturnType<typeof decode>) =>
      raster.channels === 4 ? Float64Array.from({ length: raster.w * raster.h * 3 }, (_, i) =>
        raster.data[4 * Math.floor(i / 3) + i % 3]!) : raster.data;
    switch (op) {
      case 'fft2d.magnitude':
      case 'demosaic.fft': {
        const { data, w, h } = input(1);
        const result = op === 'fft2d.magnitude' ? fft2dMagnitude(data, w, h) : demosaicSpectrum(data, w, h,
          choice('method', ['malvar', 'nearest', 'bilinear', 'hamilton-adams']),
          choice('channel', ['luma', 'red', 'green', 'blue']));
        append('magnitude', Float32Array.from(result.magnitude), result.w_px, result.h_px, 'f32');
        break;
      }
      case 'stats.histogram': {
        const { data } = input(1);
        const bins = number('bins', 256, 1, 65536, true);
        append('histogram', histogram(data, bins, number('min', 0, -Infinity), number('max', 1, -Infinity)), bins, 1, 'f64');
        break;
      }
      case 'stats.minkowski': {
        const raster = input('rgb');
        const p = params.p === 'max' || params.p === Infinity ? Infinity : number('p', 1, 1);
        const e = estimateIlluminant(packedRgb(raster), p, { dark: number('dark', 0, -Infinity),
          saturation: number('saturation', Infinity, 0) });
        scalars = { illuminant: [...e], gains: [...whiteBalanceGains(e)] };
        break;
      }
      case 'stats.cornerSigma': {
        const { data, w, h } = input(1);
        scalars = { sigma: measureCornerSigma(data, w, h, number('size_px', 16, 1, Infinity, true)) };
        break;
      }
      case 'blc.average': {
        const { frames: burst, w, h, channels } = frames();
        if (channels !== 1) return fail('PIXEL_CHANNELS');
        const calibrated = params.black_DN;
        if (calibrated !== undefined && (!Array.isArray(calibrated) || calibrated.length !== 4
            || !calibrated.every(value => Number.isFinite(value)))) return fail('PIXEL_PARAM_black_DN');
        const { average_DN, residual_DN, black_DN, ...stats } =
          averageBlackFrames_DN(burst, w, h, calibrated as BayerLevels | undefined);
        const bins = number('bins', 128, 1, 65536, true);
        append('average', average_DN, w, h, 'f64');
        append('histogram', histogram(residual_DN, bins, number('min_DN', -16, -Infinity), number('max_DN', 16, -Infinity)),
          bins, 1, 'f64');
        scalars = { black_DN: [...black_DN], frameCount: burst.length, ...stats };
        break;
      }
      case 'hdrplus.merge': {
        const subpixel = params.subpixel ?? true;
        if (typeof subpixel !== 'boolean') return fail('PIXEL_PARAM_subpixel');
        const mode = choice('mode', ['y', 'rgb']);
        const options = { mode, searchRadius_px: number('searchRadius_px', 4, 0, 64, true), subpixel };
        let cache = context.burst?.get(options);
        if (!cache) {
          const { frames: burst, w, h, channels } = frames();
          if (channels !== 1 && channels !== 3) return fail('PIXEL_CHANNELS');
          cache = prepareFftBurst(burst, w, h, { ...options, channels });
          context.burst?.set(options, cache);
        }
        const scale = number('outputScale', job.scale === 'preview' ? 1 : 2, 1, 2, true) as 1 | 2;
        const fusion = { c: number('c', 8, 0), sigma: number('sigma', 0.02, 0),
          noiseSlope: number('noiseSlope', 0, 0), scale };
        const length = cache.w_px * cache.h_px * cache.channels * scale ** 2;
        const preferred = job.outBuffers?.[0];
        const target = preferred instanceof ArrayBuffer && !used.has(preferred)
          && preferred.byteLength === length * Float32Array.BYTES_PER_ELEMENT
          ? new Float32Array(preferred) : new Float32Array(length);
        const { pixels, w_px, h_px, channels, tileCount } = fuseFftBurst(cache, fusion, target);
        outputs.push({ key: 'merged', buffer: pixels.buffer, w: w_px, h: h_px, format: channels === 3 ? 'rgbf32' : 'f32' });
        scalars = { frameCount: cache.frameCount, tileCount };
        break;
      }
      case 'jpeg.image': {
        const raster = input('either');
        const { w, h, channels } = raster;
        const quality = number('quality', 50, 1, 100, true);
        const result = channels === 1 ? reconstructJpegPlane(raster.data, w, h, quality)
          : reconstructJpegRgb(packedRgb(raster), w, h, quality, choice('sampling', ['420', '422', '444']));
        append('reconstructed', result.pixels, w, h, channels === 1 ? 'u8' : 'rgb8');
        const { zeros, blocks, rmse_DN, psnr_dB, blocking_DN } = result;
        scalars = { zeros, blocks, rmse_DN, psnr_dB, blocking_DN };
        break;
      }
      case 'raytrace.spot': {
        const kernel = context.spotOptics ?? opticalKernel();
        if (!kernel) return { t: 'error', ...identity, code: 'KERNEL_THROW', message: 'SPOT_OPTICS_UNAVAILABLE' };
        const wavelength_nm = number('wavelength_nm', 587.56, 380, 780);
        const pupilRadius_mm = number('pupilRadius_mm', kernel.doubleGaussParaxial(wavelength_nm).entranceDiameter_mm / 2, 0);
        const { points, ...summary } = spotDiagram(kernel, number('field_deg', 0, -89, 89), pupilRadius_mm,
          wavelength_nm, number('grid', 33, 1, 257, true));
        append('spots_mm', points, summary.transmitted, 1, 'xyf64');
        scalars = summary;
        break;
      }
      default: return { t: 'error', ...identity, code: 'UNKNOWN_OP', message: 'PIXEL_UNKNOWN_OP' };
    }
    return { t: 'done', ...identity, outputs, ms: (now_ms?.() ?? start) - start, ...(scalars ? { scalars } : {}) };
  } catch (error) {
    const message = error instanceof Error ? error.message : 'PIXEL_KERNEL_ERROR';
    const code = error instanceof PixelInputError || (error instanceof RangeError && /^[A-Z0-9_]+$/.test(message))
      ? 'BAD_PARAMS' : error instanceof RangeError && /allocation|array (?:buffer|length)/i.test(message)
        ? 'OOM' : 'KERNEL_THROW';
    return { t: 'error', ...identity, code, message };
  }
}

/** One instance per Worker. Asset changes and disposal invalidate the associated FFTs. */
export function createPixelDispatcher(now_ms?: () => number, spotOptics?: SpotOptics) {
  const assets = new Map<string, readonly PixelBuffer[]>();
  const labAssets = new Map<PixelJob['labId'], Set<string>>();
  const bursts = new Map<PixelJob['labId'], { key: string; prepared?: { signature: string; cache: FftBurstCache } }>();
  const releaseAsset = (labId: PixelJob['labId'], key: string) => {
    const linked = labAssets.get(labId);
    linked?.delete(key);
    if (!linked?.size) labAssets.delete(labId);
    if (bursts.get(labId)?.key === key) bursts.delete(labId);
    if (![...labAssets.values()].some(keys => keys.has(key))) assets.delete(key);
  };
  return (request: PixelJobRequest): PixelJobResult | undefined => {
    if (request.t === 'asset') {
      assets.set(request.assetKey, request.inputs);
      for (const slot of bursts.values()) {
        if (slot.key === request.assetKey) delete slot.prepared;
      }
      return;
    }
    if (request.t === 'dispose') {
      if (request.assetKey !== undefined) {
        releaseAsset(request.labId, request.assetKey);
      } else {
        for (const key of labAssets.get(request.labId) ?? []) releaseAsset(request.labId, key);
        bursts.delete(request.labId);
      }
      return;
    }
    // A synchronous job finishes before the next message is processed. The caller drops stale seqs.
    if (request.t === 'cancel') return;
    const context: PixelContext = spotOptics ? { spotOptics } : {};
    const key = request.assetKey;
    if (request.op === 'hdrplus.merge') {
      const previous = bursts.get(request.labId);
      if (previous && previous.key !== key) releaseAsset(request.labId, previous.key);
    }
    if (key !== undefined) {
      const registered = assets.get(key);
      if (registered) {
        context.inputs = registered;
        let linked = labAssets.get(request.labId);
        if (!linked) {
          linked = new Set();
          labAssets.set(request.labId, linked);
        }
        linked.add(key);
      }
      if (request.op === 'hdrplus.merge') {
        let slot = bursts.get(request.labId);
        if (!slot) {
          slot = { key };
          bursts.set(request.labId, slot);
        }
        const current = slot;
        if (request.inputs) delete current.prepared;
        const signature = (options: BurstPreparation) => JSON.stringify(options);
        context.burst = {
          get: options => {
            if (current.prepared?.signature === signature(options)) return current.prepared.cache;
            delete current.prepared;
            return undefined;
          },
          set: (options, cache) => { current.prepared = { signature: signature(options), cache }; },
        };
      }
    }
    return runPixelJob(request, context, now_ms);
  };
}
