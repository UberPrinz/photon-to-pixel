import type { LabId } from './ids.ts';

export type PixelOp = 'fft2d.magnitude' | 'demosaic.fft' | 'stats.histogram' | 'stats.minkowski'
  | 'stats.cornerSigma' | 'blc.average' | 'hdrplus.merge' | 'jpeg.image' | 'raytrace.spot';
export interface PixelBuffer {
  key: string;
  buffer: ArrayBuffer;
  w: number;
  h: number;
  format: string;
}
interface PixelJobIdentity { jobId: number; labId: LabId; op: PixelOp; seq: number }
export type PixelJob = PixelJobIdentity & {
  t: 'job';
  scale?: 'preview' | 'full';
  params?: Readonly<Record<string, unknown>>;
  assetKey?: string;
  inputs?: readonly PixelBuffer[];
  outBuffers?: readonly ArrayBuffer[];
};
export type PixelJobRequest = PixelJob
  | { t: 'asset'; assetKey: string; inputs: readonly PixelBuffer[] }
  | { t: 'cancel'; labId: LabId; op?: PixelOp; beforeSeq?: number }
  | { t: 'dispose'; labId: LabId; assetKey?: string };
export type PixelErrorCode = 'BAD_PARAMS' | 'UNKNOWN_OP' | 'KERNEL_THROW' | 'OOM';
export type PixelJobResult = PixelJobIdentity & (
  { t: 'done'; ms: number; outputs: PixelBuffer[]; scalars?: Record<string, number | number[]> }
  | { t: 'error'; code: PixelErrorCode; message: string }
);
export interface PixelWorkerClient {
  submit(job: Omit<PixelJob, 't' | 'jobId'>): void;
  onResult(fn: (result: Extract<PixelJobResult, { t: 'done' }>) => void): () => void;
  onError(fn: (error: PixelJobIdentity & { code: PixelErrorCode | 'TIMEOUT'; message: string }) => void): () => void;
  registerAsset(assetKey: string, inputs: readonly PixelBuffer[]): void;
  cancel(labId: LabId, op?: PixelOp, beforeSeq?: number): void;
  dispose(labId: LabId): void;
}
export type PixelClient = PixelWorkerClient;
