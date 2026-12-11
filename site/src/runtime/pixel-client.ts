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
export type PixelClientError = {
  jobId: number;
  labId: LabId;
  op: PixelOp;
  seq: number;
  code: PixelErrorCode | 'TIMEOUT';
  message: string;
};

export type WorkerFailedListener = (info: { labId: LabId; op: PixelOp; reason: string }) => void;

export interface PixelClientOptions {
  log?: LogFn;
  poolSize?: number;
  jobTimeoutMs?: number;
  maxRebuilds?: number;
  workerFactory?: () => Worker;
}

interface WorkerSlot {
  worker: Worker | null;
  busyKey: string | null;
  activeJob: PixelJob | null;
  timeoutId: ReturnType<typeof setTimeout> | null;
  rebuilds: number;
  disabled: boolean;
}

interface ActiveJobMeta {
  labId: LabId;
  op: PixelOp;
  generation: number;
  seq: number;
}

const DEFAULT_JOB_TIMEOUT_MS = 2000;
const DEFAULT_MAX_REBUILDS = 2;
const OP_FAILURE_THRESHOLD = 2;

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
 * - Guarantees at most 1 in-flight + 1 pending (latest overwrites) per (labId, op)
 * - Enforces cross-mount monotonic jobId + per-lab generation so eviction/remount never drops fresh jobs
 *   and late replies from a disposed mount are always discarded
 * - Bounds worker crash rebuilds (never respawns infinitely on broken chunk / idle slot)
 * - Tracks per-(labId, op) failures and emits WORKER_FAILED after 2 consecutive failures
 * - Tracks per-lab owned asset keys and releases both main-thread masters & worker caches on dispose
 */
export class PtpPixelClient implements PixelWorkerClient {
  private readonly poolSize: number;
  private readonly log: LogFn;
  private readonly jobTimeoutMs: number;
  private readonly maxRebuilds: number;
  private readonly workerFactory: () => Worker;

  private readonly slots: WorkerSlot[] = [];
  private readonly inFlightByKey = new Map<string, number>();
  private readonly pendingByKey = new Map<string, PixelJob>();
  private readonly activeJobMeta = new Map<number, ActiveJobMeta>();
  private readonly lastAppliedJobId = new Map<string, number>();
  private readonly labGeneration = new Map<LabId, number>();
  private readonly consecutiveFailures = new Map<string, number>();
  private readonly completedByLab = new Map<LabId, number>();

  private readonly cachedAssets = new Map<string, readonly PixelBuffer[]>();
  private readonly assetsByLab = new Map<LabId, Set<string>>();

  private readonly resultListeners = new Set<(res: DoneResult) => void>();
  private readonly errorListeners = new Set<(err: PixelClientError) => void>();
  private readonly workerFailedListeners = new Set<WorkerFailedListener>();
  private nextJobId = 1;

  constructor(options: PixelClientOptions | LogFn = {}, poolSize?: number) {
    if (typeof options === 'function') {
      this.log = options;
      this.poolSize = poolSize ?? computePoolSize();
      this.jobTimeoutMs = DEFAULT_JOB_TIMEOUT_MS;
      this.maxRebuilds = DEFAULT_MAX_REBUILDS;
      this.workerFactory = () => new Worker(new URL('./pixel-worker.ts', import.meta.url), { type: 'module' });
    } else {
      this.log = options.log ?? logEvent;
      this.poolSize = options.poolSize ?? poolSize ?? computePoolSize();
      this.jobTimeoutMs = options.jobTimeoutMs ?? DEFAULT_JOB_TIMEOUT_MS;
      this.maxRebuilds = options.maxRebuilds ?? DEFAULT_MAX_REBUILDS;
      this.workerFactory = options.workerFactory
        ?? (() => new Worker(new URL('./pixel-worker.ts', import.meta.url), { type: 'module' }));
    }
  }

  getCompletedCount(labId: LabId): number {
    return this.completedByLab.get(labId) ?? 0;
  }

  getGeneration(labId: LabId): number {
    return this.labGeneration.get(labId) ?? 0;
  }

  getCachedAssetKeys(): string[] {
    return Array.from(this.cachedAssets.keys());
  }

  private ensureWorkers(): void {
    if (this.slots.length > 0) return;
    if (typeof Worker === 'undefined' && !this.workerFactory) return;
    for (let i = 0; i < this.poolSize; i++) {
      this.slots.push(this.spawnSlot(i, 0));
    }
  }

  private spawnSlot(index: number, rebuilds: number): WorkerSlot {
    let worker: Worker | null = null;
    try {
      worker = this.workerFactory();
    } catch (err) {
      this.log({
        level: 'error',
        code: 'WORKER_SPAWN_FAILED',
        context: { slot: index, err: String(err) },
      });
      return {
        worker: null,
        busyKey: null,
        activeJob: null,
        timeoutId: null,
        rebuilds: this.maxRebuilds,
        disabled: true,
      };
    }

    const slot: WorkerSlot = {
      worker,
      busyKey: null,
      activeJob: null,
      timeoutId: null,
      rebuilds,
      disabled: false,
    };

    worker.addEventListener('message', (event: MessageEvent<PixelJobResult>) => {
      this.handleWorkerMessage(index, event.data);
    });
    worker.addEventListener('error', (event) => {
      this.handleWorkerError(index, event.message || 'Worker error');
    });

    // Replay cached assets into newly spawned worker
    for (const [assetKey, inputs] of this.cachedAssets.entries()) {
      const clones = inputs.map((buf) => ({ ...buf, buffer: buf.buffer.slice(0) }));
      const msg: PixelJobRequest = { t: 'asset', assetKey, inputs: clones };
      worker.postMessage(msg, clones.map((b) => b.buffer));
    }
    return slot;
  }

  private recordOpFailure(labId: LabId, op: PixelOp, reason: string): void {
    const key = `${labId}:${op}`;
    const count = (this.consecutiveFailures.get(key) ?? 0) + 1;
    this.consecutiveFailures.set(key, count);
    if (count >= OP_FAILURE_THRESHOLD) {
      this.log({
        level: 'error',
        code: 'WORKER_FAILED',
        labId,
        context: { op, failures: count, reason },
      });
      for (const fn of this.workerFailedListeners) {
        fn({ labId, op, reason });
      }
    }
  }

  private handleWorkerError(index: number, message: string): void {
    const slot = this.slots[index];
    if (!slot) return;
    const job = slot.activeJob;
    if (slot.timeoutId) {
      clearTimeout(slot.timeoutId);
      slot.timeoutId = null;
    }
    if (slot.busyKey) {
      this.inFlightByKey.delete(slot.busyKey);
      slot.busyKey = null;
    }
    slot.activeJob = null;

    this.log({
      level: 'error',
      code: 'WORKER_CRASH',
      ...(job ? { labId: job.labId } : {}),
      context: { slot: index, rebuilds: slot.rebuilds, message },
    });

    if (job) {
      this.activeJobMeta.delete(job.jobId);
      for (const fn of this.errorListeners) {
        fn({
          jobId: job.jobId,
          labId: job.labId,
          op: job.op,
          seq: job.seq,
          code: 'KERNEL_THROW',
          message,
        });
      }
      this.recordOpFailure(job.labId, job.op, message);
    }

    slot.worker?.terminate();
    slot.worker = null;

    // Never respawn indefinitely or respawn an idle broken slot!
    const hasWork = Boolean(job) || this.pendingByKey.size > 0;
    if (slot.rebuilds >= this.maxRebuilds) {
      slot.disabled = true;
      // Fail any pending jobs if ALL slots are now disabled
      if (this.slots.every((s) => s.disabled)) {
        for (const pending of this.pendingByKey.values()) {
          this.activeJobMeta.delete(pending.jobId);
          this.recordOpFailure(pending.labId, pending.op, 'ALL_WORKERS_DISABLED');
          this.recordOpFailure(pending.labId, pending.op, 'ALL_WORKERS_DISABLED');
        }
        this.pendingByKey.clear();
      }
      return;
    }

    slot.rebuilds += 1;
    if (!hasWork) {
      // Leave slot dormant until next submit instead of crash-looping while idle
      return;
    }
    this.slots[index] = this.spawnSlot(index, slot.rebuilds);
    this.drainQueue();
  }

  private rebuildSlotAfterTimeout(index: number): void {
    const old = this.slots[index];
    if (!old) return;
    if (old.timeoutId) {
      clearTimeout(old.timeoutId);
      old.timeoutId = null;
    }
    if (old.busyKey) {
      this.inFlightByKey.delete(old.busyKey);
      old.busyKey = null;
    }
    old.activeJob = null;
    old.worker?.terminate();
    old.worker = null;

    if (old.rebuilds >= this.maxRebuilds) {
      old.disabled = true;
      return;
    }
    this.slots[index] = this.spawnSlot(index, old.rebuilds + 1);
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

    const meta = this.activeJobMeta.get(msg.jobId);
    this.activeJobMeta.delete(msg.jobId);

    const currentGen = this.labGeneration.get(msg.labId) ?? 0;
    const lastJobId = this.lastAppliedJobId.get(key) ?? 0;

    // Accept ONLY if job belongs to the active mount generation AND is monotonic in cross-mount jobId
    if (meta && meta.generation === currentGen && msg.jobId >= lastJobId) {
      this.lastAppliedJobId.set(key, msg.jobId);
      if (msg.t === 'done') {
        slot.rebuilds = 0;
        this.consecutiveFailures.delete(key);
        this.completedByLab.set(msg.labId, (this.completedByLab.get(msg.labId) ?? 0) + 1);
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
        this.recordOpFailure(msg.labId, msg.op, msg.message);
      }
    }

    this.drainQueue();
  }

  private drainQueue(): void {
    for (let i = 0; i < this.slots.length; i++) {
      let slot = this.slots[i]!;
      if (slot.disabled || slot.busyKey !== null) continue;

      let pickedKey: string | null = null;
      let pickedJob: PixelJob | null = null;
      for (const [key, job] of this.pendingByKey.entries()) {
        if (this.inFlightByKey.has(key)) continue;
        pickedKey = key;
        pickedJob = job;
        break;
      }
      if (!pickedKey || !pickedJob) break;

      if (!slot.worker) {
        slot = this.spawnSlot(i, slot.rebuilds);
        this.slots[i] = slot;
        if (slot.disabled || !slot.worker) continue;
      }

      this.pendingByKey.delete(pickedKey);
      this.inFlightByKey.set(pickedKey, pickedJob.jobId);
      slot.busyKey = pickedKey;
      slot.activeJob = pickedJob;

      const transfers = collectTransfers(pickedJob);
      slot.worker.postMessage(pickedJob, transfers);

      const active = pickedJob;
      slot.timeoutId = setTimeout(() => {
        this.activeJobMeta.delete(active.jobId);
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
            message: `Worker op ${active.op} exceeded ${this.jobTimeoutMs}ms`,
          });
        }
        this.recordOpFailure(active.labId, active.op, 'TIMEOUT');
        this.rebuildSlotAfterTimeout(i);
      }, this.jobTimeoutMs);
    }
  }

  submit(job: Omit<PixelJob, 't' | 'jobId'>): void {
    this.ensureWorkers();
    if (this.slots.length > 0 && this.slots.every((s) => s.disabled)) {
      this.recordOpFailure(job.labId, job.op, 'ALL_WORKERS_DISABLED');
      return;
    }

    const jobId = this.nextJobId++;
    const generation = this.labGeneration.get(job.labId) ?? 0;
    const fullJob: PixelJob = {
      ...job,
      t: 'job',
      jobId,
    };
    const key = `${job.labId}:${job.op}`;
    const prevPending = this.pendingByKey.get(key);
    if (prevPending) {
      this.activeJobMeta.delete(prevPending.jobId);
    }
    this.activeJobMeta.set(jobId, { labId: job.labId, op: job.op, generation, seq: job.seq });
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

  onError(fn: (error: PixelClientError) => void): () => void {
    this.errorListeners.add(fn);
    return () => {
      this.errorListeners.delete(fn);
    };
  }

  onWorkerFailed(fn: WorkerFailedListener): () => void {
    this.workerFailedListeners.add(fn);
    return () => {
      this.workerFailedListeners.delete(fn);
    };
  }

  registerAsset(assetKey: string, inputs: readonly PixelBuffer[], ownerLabId?: LabId): void {
    this.ensureWorkers();
    // Retain a master copy for worker recovery while transferring clones to live workers
    const master = inputs.map((buf) => ({ ...buf, buffer: buf.buffer.slice(0) }));
    this.cachedAssets.set(assetKey, master);
    if (ownerLabId) {
      let owned = this.assetsByLab.get(ownerLabId);
      if (!owned) {
        owned = new Set();
        this.assetsByLab.set(ownerLabId, owned);
      }
      owned.add(assetKey);
    }
    for (const slot of this.slots) {
      if (!slot.worker || slot.disabled) continue;
      const clones = master.map((buf) => ({ ...buf, buffer: buf.buffer.slice(0) }));
      const msg: PixelJobRequest = { t: 'asset', assetKey, inputs: clones };
      slot.worker.postMessage(msg, clones.map((b) => b.buffer));
    }
  }

  cancel(labId: LabId, op?: PixelOp, beforeSeq?: number): void {
    for (const [key, job] of this.pendingByKey.entries()) {
      if (op ? key === `${labId}:${op}` : key.startsWith(`${labId}:`)) {
        this.activeJobMeta.delete(job.jobId);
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
      if (slot.worker && !slot.disabled) {
        slot.worker.postMessage(msg);
      }
    }
  }

  dispose(labId: LabId, assetKey?: string): void {
    if (assetKey !== undefined) {
      this.cachedAssets.delete(assetKey);
      this.assetsByLab.get(labId)?.delete(assetKey);
      const msg: PixelJobRequest = { t: 'dispose', labId, assetKey };
      for (const slot of this.slots) {
        if (slot.worker && !slot.disabled) slot.worker.postMessage(msg);
      }
      return;
    }

    // Bump mount generation so any late in-flight replies from the old mount are dropped
    this.labGeneration.set(labId, (this.labGeneration.get(labId) ?? 0) + 1);
    this.cancel(labId);

    for (const key of Array.from(this.lastAppliedJobId.keys())) {
      if (key.startsWith(`${labId}:`)) this.lastAppliedJobId.delete(key);
    }
    for (const key of Array.from(this.consecutiveFailures.keys())) {
      if (key.startsWith(`${labId}:`)) this.consecutiveFailures.delete(key);
    }

    // Release all master asset copies owned by this lab and notify EVERY worker slot explicitly
    const owned = this.assetsByLab.get(labId);
    if (owned) {
      for (const key of owned) {
        this.cachedAssets.delete(key);
        const assetDispose: PixelJobRequest = { t: 'dispose', labId, assetKey: key };
        for (const slot of this.slots) {
          if (slot.worker && !slot.disabled) slot.worker.postMessage(assetDispose);
        }
      }
      this.assetsByLab.delete(labId);
    }

    const msg: PixelJobRequest = { t: 'dispose', labId };
    for (const slot of this.slots) {
      if (slot.worker && !slot.disabled) slot.worker.postMessage(msg);
    }
  }

  /** Creates a mount-scoped client view that tracks owned assets and auto-unsubscribes listeners on dispose. */
  createScopedClient(labId: LabId): { client: PixelWorkerClient; release: () => void } {
    const mountGen = this.getGeneration(labId);
    const unsubs: (() => void)[] = [];
    let released = false;

    const client: PixelWorkerClient = {
      submit: (job) => {
        if (released || this.getGeneration(labId) !== mountGen) return;
        this.submit(job);
      },
      onResult: (fn) => {
        const unsub = this.onResult((res) => {
          if (released || this.getGeneration(labId) !== mountGen) return;
          if (res.labId !== labId) return;
          fn(res);
        });
        unsubs.push(unsub);
        return unsub;
      },
      onError: (fn) => {
        const unsub = this.onError((err) => {
          if (released || this.getGeneration(labId) !== mountGen) return;
          if (err.labId !== labId) return;
          fn(err as Parameters<typeof fn>[0]);
        });
        unsubs.push(unsub);
        return unsub;
      },
      registerAsset: (assetKey, inputs) => {
        if (released) return;
        this.registerAsset(assetKey, inputs, labId);
      },
      cancel: (id, op, beforeSeq) => {
        this.cancel(id, op, beforeSeq);
      },
      dispose: (id) => {
        this.dispose(id);
      },
    };

    const release = () => {
      if (released) return;
      released = true;
      for (const u of unsubs) u();
      unsubs.length = 0;
      this.dispose(labId);
    };

    return { client, release };
  }

  terminateAll(): void {
    for (const slot of this.slots) {
      if (slot.timeoutId) clearTimeout(slot.timeoutId);
      slot.worker?.terminate();
    }
    this.slots.length = 0;
    this.inFlightByKey.clear();
    this.pendingByKey.clear();
    this.activeJobMeta.clear();
    this.cachedAssets.clear();
    this.assetsByLab.clear();
  }
}

let singletonClient: PtpPixelClient | null = null;

export function getPixelClient(): PtpPixelClient {
  if (!singletonClient) {
    singletonClient = new PtpPixelClient();
  }
  return singletonClient;
}

export function resetPixelClientForTests(): void {
  singletonClient?.terminateAll();
  singletonClient = null;
}
