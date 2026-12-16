import type { PixelBuffer, PixelJob, PixelJobResult } from '@ptp/lab-contract/pixel';
import { expect, it } from 'vitest';
import { createPixelDispatcher, runPixelJob } from '../src/px-ops.ts';
import { computeHdrTileGrid } from '../src/display/hdrMerge.ts';

const identity = { t: 'job', jobId: 1, labId: 'ch8.hdrplus-merge', seq: 1 } as const;
const makeBuffer = (buffer: ArrayBuffer, w: number, h: number, format: string): PixelBuffer =>
  ({ key: 'input', buffer, w, h, format });

function done(result: PixelJobResult | undefined): Extract<PixelJobResult, { t: 'done' }> {
  if (result?.t !== 'done') throw new Error(JSON.stringify(result));
  return result;
}

it('reuses a supplied transferable output buffer and preserves the job identity', () => {
  const source = makeBuffer(Float32Array.of(.5, .5, .5, .5).buffer, 2, 2, 'f32');
  const output = new ArrayBuffer(16);
  const result = done(runPixelJob({ ...identity, op: 'fft2d.magnitude', inputs: [source], outBuffers: [output] }));
  expect(result).toMatchObject({ jobId: 1, labId: identity.labId, seq: 1, op: 'fft2d.magnitude' });
  expect(result.outputs[0]).toEqual({ key: 'magnitude', buffer: output, w: 2, h: 2, format: 'f32' });
  expect(new Float32Array(output)).toEqual(Float32Array.of(0, 0, 0, .5));
  expect(done(runPixelJob({ ...identity, op: 'demosaic.fft', inputs: [source] })).outputs[0]!.key).toBe('magnitude');
});

it('dispatches 100-frame BLC, histogram, corner sigma and Minkowski operations', () => {
  const inputs = Array.from({ length: 100 }, (_, i) =>
    makeBuffer(Float64Array.of(512 + i, 500 + i, 503 + i, 540 + i).buffer, 2, 2, 'f64'));
  const blc = done(runPixelJob({ ...identity, op: 'blc.average', inputs }));
  expect(blc.scalars?.frameCount).toBe(100);
  expect(blc.scalars?.bias_DN).toBe(12.5);
  expect(blc.scalars?.clippedFraction).toBe(.5);
  expect(blc.scalars?.black_DN).toEqual([561.5, 549.5, 552.5, 589.5]);
  expect(blc.outputs.map(out => out.key)).toEqual(['average', 'histogram']);
  const input = makeBuffer(Float64Array.of(0, .25, .75, 1).buffer, 2, 2, 'f64');
  const hist = done(runPixelJob({ ...identity, op: 'stats.histogram', params: { bins: 2 }, inputs: [input] }));
  expect(new Float64Array(hist.outputs[0]!.buffer)).toEqual(Float64Array.of(2, 2));
  const corners = done(runPixelJob({ ...identity, op: 'stats.cornerSigma', params: { size_px: 1 }, inputs: [input] }));
  expect(corners.scalars?.sigma).toEqual([0, 0, 0, 0]);
  const rgb = makeBuffer(Float32Array.of(.125, .5, .25, .25, .25, .125).buffer, 2, 1, 'rgbf32');
  const awb = done(runPixelJob({ ...identity, op: 'stats.minkowski', params: { p: 'max' }, inputs: [rgb] }));
  expect(awb.scalars?.gains).toEqual([2, 1, 2]);
});

it('reuses FFT preparation across Wiener and preview/full requests, then invalidates on asset change', () => {
  const dispatch = createPixelDispatcher();
  const inputs = [.25, .27].map(sample => makeBuffer(new Float32Array(16 ** 2).fill(sample).buffer, 16, 16, 'f32'));
  const assetKey = 'burst';
  const request: PixelJob = { ...identity, op: 'hdrplus.merge', assetKey, scale: 'preview',
    params: { c: 8, sigma: .01, searchRadius_px: 0 } };
  dispatch({ t: 'asset', assetKey, inputs });
  const first = done(dispatch(request));
  expect(first.outputs[0]).toMatchObject({ w: 16, h: 16 });
  // Detach source frames after initial preparation. Wiener updates still have the cached coefficients.
  for (const frame of inputs) structuredClone(frame.buffer, { transfer: [frame.buffer] });
  const next = done(dispatch({ ...request, scale: 'full', params: { ...request.params, sigma: .2 } }));
  expect(next.outputs[0]).toMatchObject({ w: 32, h: 32 });
  expect(new Float32Array(next.outputs[0]!.buffer)[0]).toBeGreaterThan(new Float32Array(first.outputs[0]!.buffer)[0]!);
  const updated = makeBuffer(new Float32Array(16 ** 2).fill(.75).buffer, 16, 16, 'f32');
  dispatch({ t: 'asset', assetKey, inputs: [updated] });
  const replacement = done(dispatch(request));
  expect(new Float32Array(replacement.outputs[0]!.buffer)[0]).toBe(.75);
  dispatch({ t: 'dispose', labId: identity.labId, assetKey });
  expect(dispatch(request)).toMatchObject({ t: 'error', code: 'BAD_PARAMS' });
});

it('keeps only the active HDR+ burst and writes directly into a recycled 2× output', () => {
  const dispatch = createPixelDispatcher();
  const inputs = [0.25, 0.75].map(sample =>
    makeBuffer(new Float32Array(16 ** 2).fill(sample).buffer, 16, 16, 'f32'));
  const request = { ...identity, op: 'hdrplus.merge', params: { searchRadius_px: 0 } } as const;
  const output = new ArrayBuffer(32 ** 2 * Float32Array.BYTES_PER_ELEMENT);
  dispatch({ t: 'asset', assetKey: 'burst-1', inputs: inputs.slice(0, 1) });
  const first = done(dispatch({ ...request, assetKey: 'burst-1', outBuffers: [output] }));
  expect(first.outputs[0]!.buffer).toBe(output);
  expect(new Float32Array(output)[0]).toBe(.25);
  dispatch({ t: 'asset', assetKey: 'burst-2', inputs: inputs.slice(1) });
  const active = done(dispatch({ ...request, assetKey: 'burst-2', outBuffers: [output] }));
  expect(active.outputs[0]!.buffer).toBe(output);
  expect(new Float32Array(output)[0]).toBe(.75);
  expect(dispatch({ ...request, op: 'stats.histogram', assetKey: 'burst-1' })).toMatchObject({ t: 'error', code: 'BAD_PARAMS' });
  dispatch({ t: 'dispose', labId: request.labId });
  for (const assetKey of ['burst-1', 'burst-2']) {
    expect(dispatch({ ...request, assetKey })).toMatchObject({ t: 'error', code: 'BAD_PARAMS' });
  }
});

it.each([[256, 192, 'y'], [192, 144, 'rgb']] as const)(
  'produces a 2× image from eight %i × %i frames in %s mode', (w, h, mode) => {
    const dispatch = createPixelDispatcher();
    const frame = new Float32Array(w * h * 3).fill(.5).buffer;
    const inputs = Array.from({ length: 8 }, () => makeBuffer(frame, w, h, 'rgbf32'));
    const result = done(dispatch({ ...identity, op: 'hdrplus.merge', inputs, params: { mode, searchRadius_px: 0 } }));
    expect(result.scalars?.frameCount).toBe(8);
    expect(computeHdrTileGrid(w, h)).toMatchObject(w === 256
      ? { columns: 33, rows: 25, tileCount: 825 } : { columns: 25, rows: 19, tileCount: 475 });
    expect(result.scalars?.tileCount).toBe(computeHdrTileGrid(w, h).tileCount);
    expect(result.outputs[0]).toMatchObject({ w: 2 * w, h: 2 * h, format: 'rgbf32' });
    const pixels = new Float32Array(result.outputs[0]!.buffer);
    expect(pixels[0]).toBe(.5);
    expect(pixels.at(-1)).toBe(.5);
  },
);

it('reconstructs a 256² photo with quality-dependent coefficient counts and metrics', () => {
  const input = new Uint8ClampedArray(256 ** 2);
  for (let i = 0; i < input.length; i++) input[i] = Math.round(127 + 110 * Math.sin(i % 256 / 15) * Math.sin((i >> 8) / 12));
  const source = makeBuffer(input.buffer, 256, 256, 'u8');
  const low = done(runPixelJob({ ...identity, op: 'jpeg.image', params: { quality: 15 }, inputs: [source] }));
  const high = done(runPixelJob({ ...identity, op: 'jpeg.image', params: { quality: 90 }, inputs: [source] }));
  expect(low.scalars?.zeros).toBeGreaterThan(high.scalars?.zeros as number);
  expect(high.scalars?.psnr_dB).toBeGreaterThan(low.scalars?.psnr_dB as number);
  expect(low.outputs[0]).toMatchObject({ key: 'reconstructed', w: 256, h: 256, format: 'u8' });
});

it('maps invalid job parameters and unknown operations to contract error codes', () => {
  expect(runPixelJob({ ...identity, op: 'stats.histogram' })).toMatchObject({ t: 'error', code: 'BAD_PARAMS' });
  expect(runPixelJob({ ...identity, op: 'unknown' } as unknown as PixelJob)).toMatchObject({ t: 'error', code: 'UNKNOWN_OP' });
});

it('packages spot-diagram coordinates and physical readouts from the optics track', () => {
  const dispatch = createPixelDispatcher(undefined, {
    doubleGaussParaxial: () => ({ entranceDiameter_mm: 10 }),
    doubleGaussField: (_field, y_mm, _wavelength, x_mm) => ({ image_mm: [x_mm / 10, y_mm / 10, 0] }),
  });
  const job = done(dispatch({ ...identity, op: 'raytrace.spot', params: { grid: 3 } }));
  expect(job.scalars).toMatchObject({ attempted: 9, transmitted: 9 });
  for (const value of job.scalars?.centroid_mm as number[]) expect(value).toBeCloseTo(0, 14);
  expect(job.outputs[0]).toMatchObject({ key: 'spots_mm', w: 9, h: 1, format: 'xyf64' });
  expect(new Float64Array(job.outputs[0]!.buffer)).toHaveLength(18);
});
