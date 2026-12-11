import type { LabId, LogFn } from '@ptp/lab-contract';
import type {
  PixelBuffer,
  PixelErrorCode,
  PixelJob,
  PixelJobRequest,
  PixelJobResult,
  PixelOp,
  PixelWorkerClient,
} from '@ptp/lab-contract/pixel';
import { logEvent } from './log';

type DoneResult = Extract<PixelJobResult, { t: 'done' }>;
type ErrorResult = {
  jobId: number;
  labId: LabId;
  op: PixelOp;
  seq: number;
  code: PixelErrorCode | 'TIMEOUT';
  message: string;
};

interface WorkerSlot {
  worker: Worker;
  busyKey: string | null;
  activeJob: PixelJob | null;
  timeoutId: ReturnType<typeof setTimeout> | null;
}

const JOB_TIMEOUT_MS = 2000;

function computePoolSize(): number {
  const cores = typeof navigator !== 'undefined' && navigator.hardwareConcurrency
    ? navigator.hardwareConcurrency
    : 2;
  return Math.max(1, Math.min(2, cores - 1));
}

function collectTransfers(job: PixelJob): Transferable[] {
  const list: Transferable[] = [];
  if (job.inputs) {
    for (const item of job.inputs) list.push(item.buffer);
  }
  if (job.outBuffers) {
    for (const buf of job.outBuffers) list.push(buf);
  }
  return list;
}

/**
 * Dedicated Worker Pool with Transferable ArrayBuffer ping-pong (ZERO SharedArrayBuffer).
 * Guarantees at most 1 in-flight + 1 pending (latest overwrites) per (labId, op),
 * drops stale out-of-order seq responses, and terminates/rebuilds on 2000ms timeout.
 */
export class PtpPixelClient implements PixelWorkerClient {
  private readonly poolSize: number;
  private readonly log: LogFn;
  private readonly slots: WorkerSlot[] = [];
  private readonly inFlightByKey = new Map<string, number>();
  private readonly pendingByKey = new Map<string, PixelJob>();
  private readonly lastAppliedSeq = new Map<string, number>();
  private readonly cachedAssets = new Map<string, readonly PixelBuffer[]>();
  private readonly resultListeners = new Set<(res: DoneResult) => void>();
  private readonly errorListeners = new Set<(err: ErrorResult) => void>();
  private nextJobId = 1;

  constructor(log: LogFn = logEvent, poolSize: number = computePoolSize()) {
    this.log = log;
    this.poolSize = poolSize;
  }

  private ensureWorkers(): void {
    if (this.slots.length > 0 || typeof Worker === 'undefined') return;
    for (let i = 0; i < this.poolSize; i++) {
      this.slots.push(this.spawnSlot(i));
    }
  }

  private spawnSlot(index: number): WorkerSlot {
    const worker = new Worker(new URL('./pixel-worker.ts', import.meta.url), { type: 'module' });
    const slot: WorkerSlot = {
      worker,
      busyKey: null,
      activeJob: null,
      timeoutId: null,
    };

    worker.addEventListener('message', (event: MessageEvent<PixelJobResult>) => {
      this.handleWorkerMessage(index, event.data);
    });
    worker.addEventListener('error', (event) => {
      const job = slot.activeJob;
      this.log({
        level: 'error',
        code: 'WORKER_CRASH',
        ...(job ? { labId: job.labId } : {}),
        context: { message: event.message },
      });
      this.rebuildSlot(index);
    });

    // Replay cached assets into newly spawned worker
    for (const [assetKey, inputs] of this.cachedAssets.entries()) {
      const clones = inputs.map((buf) => ({ ...buf, buffer: buf.buffer.slice(0) }));
      const msg: PixelJobRequest = { t: 'asset', assetKey, inputs: clones };
      worker.postMessage(msg, clones.map((b) => b.buffer));
    }
    return slot;
  }

  private rebuildSlot(index: number): void {
    const old = this.slots[index];
    if (!old) return;
    if (old.timeoutId) clearTimeout(old.timeoutId);
    if (old.busyKey) this.inFlightByKey.delete(old.busyKey);
    old.worker.terminate();
    this.slots[index] = this.spawnSlot(index);
    this.drainQueue();
  }

  private handleWorkerMessage(slotIndex: number, msg: PixelJobResult): void {
    const slot = this.slots[slotIndex];
    if (!slot) return;
    if (slot.timeoutId) {
      clearTimeout(slot.timeoutId);
      slot.timeoutId = null;
    }
    const key = `${msg.labId}:${msg.op}`;
    slot.busyKey = null;
    slot.activeJob = null;
    this.inFlightByKey.delete(key);

    const lastSeq = this.lastAppliedSeq.get(key) ?? -1;
    if (msg.seq >= lastSeq) {
      this.lastAppliedSeq.set(key, msg.seq);
      if (msg.t === 'done') {
        for (const fn of this.resultListeners) fn(msg);
      } else {
        this.log({
          level: 'error',
          code: msg.code,
          labId: msg.labId,
          context: { op: msg.op, jobId: msg.jobId, seq: msg.seq, message: msg.message },
        });
        for (const fn of this.errorListeners) {
          fn({
            jobId: msg.jobId,
            labId: msg.labId,
            op: msg.op,
            seq: msg.seq,
            code: msg.code,
            message: msg.message,
          });
        }
      }
    }

    this.drainQueue();
  }

  private drainQueue(): void {
    for (let i = 0; i < this.slots.length; i++) {
      const slot = this.slots[i]!;
      if (slot.busyKey !== null) continue;

      let pickedKey: string | null = null;
      let pickedJob: PixelJob | null = null;
      for (const [key, job] of this.pendingByKey.entries()) {
        if (this.inFlightByKey.has(key)) continue;
        pickedKey = key;
        pickedJob = job;
        break;
      }
      if (!pickedKey || !pickedJob) break;

      this.pendingByKey.delete(pickedKey);
      this.inFlightByKey.set(pickedKey, pickedJob.jobId);
      slot.busyKey = pickedKey;
      slot.activeJob = pickedJob;

      const transfers = collectTransfers(pickedJob);
      slot.worker.postMessage(pickedJob, transfers);

      const active = pickedJob;
      slot.timeoutId = setTimeout(() => {
        this.log({
          level: 'warn',
          code: 'WORKER_TIMEOUT',
          labId: active.labId,
          context: { op: active.op, jobId: active.jobId, seq: active.seq, scale: active.scale },
        });
        for (const fn of this.errorListeners) {
          fn({
            jobId: active.jobId,
            labId: active.labId,
            op: active.op,
            seq: active.seq,
            code: 'TIMEOUT',
            message: `Worker op ${active.op} exceeded ${JOB_TIMEOUT_MS}ms`,
          });
        }
        this.rebuildSlot(i);
      }, JOB_TIMEOUT_MS);
    }
  }

  submit(job: Omit<PixelJob, 't' | 'jobId'>): void {
    this.ensureWorkers();
    const fullJob: PixelJob = {
      ...job,
      t: 'job',
      jobId: this.nextJobId++,
    };
    const key = `${job.labId}:${job.op}`;
    // Latest job overwrites any pending job for the same (labId, op)
    this.pendingByKey.set(key, fullJob);
    this.drainQueue();
  }

  onResult(fn: (result: DoneResult) => void): () => void {
    this.resultListeners.add(fn);
    return () => {
      this.resultListeners.delete(fn);
    };
  }

  onError(fn: (error: ErrorResult) => void): () => void {
    this.errorListeners.add(fn);
    return () => {
      this.errorListeners.delete(fn);
    };
  }

  registerAsset(assetKey: string, inputs: readonly PixelBuffer[]): void {
    this.ensureWorkers();
    // Retain a master copy for worker recovery while transferring clones to live workers
    const master = inputs.map((buf) => ({ ...buf, buffer: buf.buffer.slice(0) }));
    this.cachedAssets.set(assetKey, master);
    for (const slot of this.slots) {
      const clones = master.map((buf) => ({ ...buf, buffer: buf.buffer.slice(0) }));
      const msg: PixelJobRequest = { t: 'asset', assetKey, inputs: clones };
      slot.worker.postMessage(msg, clones.map((b) => b.buffer));
    }
  }

  cancel(labId: LabId, op?: PixelOp, beforeSeq?: number): void {
    for (const key of this.pendingByKey.keys()) {
      if (op ? key === `${labId}:${op}` : key.startsWith(`${labId}:`)) {
        this.pendingByKey.delete(key);
      }
    }
    const msg: PixelJobRequest = {
      t: 'cancel',
      labId,
      ...(op ? { op } : {}),
      ...(beforeSeq !== undefined ? { beforeSeq } : {}),
    };
    for (const slot of this.slots) {
      slot.worker.postMessage(msg);
    }
  }

  dispose(labId: LabId): void {
    this.cancel(labId);
    const msg: PixelJobRequest = { t: 'dispose', labId };
    for (const slot of this.slots) {
      slot.worker.postMessage(msg);
    }
  }

  terminateAll(): void {
    for (const slot of this.slots) {
      if (slot.timeoutId) clearTimeout(slot.timeoutId);
      slot.worker.terminate();
    }
    this.slots.length = 0;
    this.inFlightByKey.clear();
    this.pendingByKey.clear();
  }
}

let singletonClient: PtpPixelClient | null = null;

export function getPixelClient(): PtpPixelClient {
  if (!singletonClient) {
    singletonClient = new PtpPixelClient();
  }
  return singletonClient;
}
