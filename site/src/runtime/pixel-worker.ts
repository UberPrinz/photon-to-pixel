/// <reference lib="webworker" />
import type { PixelBuffer, PixelJob, PixelJobRequest, PixelJobResult } from '@ptp/lab-contract/pixel';
import * as physics from '@ptp/physics';

const assetCache = new Map<string, readonly PixelBuffer[]>();
const cancelledBeforeSeq = new Map<string, number>();

type PixelDispatch = (job: PixelJob, assets: readonly PixelBuffer[] | undefined) => {
  outputs: PixelBuffer[];
  scalars?: Record<string, number | number[]>;
};

function getPhysicsDispatcher(): PixelDispatch | null {
  const px = physics.pixel as Record<string, unknown>;
  if (typeof px.runPixelOp === 'function') {
    return px.runPixelOp as PixelDispatch;
  }
  return null;
}

self.addEventListener('message', (event: MessageEvent<PixelJobRequest>) => {
  const msg = event.data;
  if (!msg || typeof msg !== 'object') return;

  if (msg.t === 'asset') {
    assetCache.set(msg.assetKey, msg.inputs);
    return;
  }

  if (msg.t === 'cancel') {
    const key = msg.op ? `${msg.labId}:${msg.op}` : `${msg.labId}:*`;
    cancelledBeforeSeq.set(key, msg.beforeSeq ?? Number.MAX_SAFE_INTEGER);
    return;
  }

  if (msg.t === 'dispose') {
    if (msg.assetKey) assetCache.delete(msg.assetKey);
    for (const key of cancelledBeforeSeq.keys()) {
      if (key.startsWith(`${msg.labId}:`)) cancelledBeforeSeq.delete(key);
    }
    return;
  }

  if (msg.t === 'job') {
    const cancelOp = cancelledBeforeSeq.get(`${msg.labId}:${msg.op}`) ?? -1;
    const cancelAll = cancelledBeforeSeq.get(`${msg.labId}:*`) ?? -1;
    if (msg.seq < Math.max(cancelOp, cancelAll)) return;

    const t0 = performance.now();
    try {
      const dispatcher = getPhysicsDispatcher();
      if (!dispatcher) {
        const res: PixelJobResult = {
          t: 'error',
          jobId: msg.jobId,
          labId: msg.labId,
          op: msg.op,
          seq: msg.seq,
          code: 'UNKNOWN_OP',
          message: `Pixel op dispatcher not registered yet for ${msg.op}`,
        };
        self.postMessage(res);
        return;
      }

      const assets = msg.assetKey ? assetCache.get(msg.assetKey) : undefined;
      const result = dispatcher(msg, assets);
      const transfers = result.outputs.map((buf) => buf.buffer);
      const response: PixelJobResult = {
        t: 'done',
        jobId: msg.jobId,
        labId: msg.labId,
        op: msg.op,
        seq: msg.seq,
        ms: performance.now() - t0,
        outputs: result.outputs,
        ...(result.scalars ? { scalars: result.scalars } : {}),
      };
      self.postMessage(response, transfers);
    } catch (err) {
      const res: PixelJobResult = {
        t: 'error',
        jobId: msg.jobId,
        labId: msg.labId,
        op: msg.op,
        seq: msg.seq,
        code: 'KERNEL_THROW',
        message: err instanceof Error ? err.message : String(err),
      };
      self.postMessage(res);
    }
  }
});
