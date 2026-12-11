import { describe, expect, it, vi } from 'vitest';
import type { LabId, LogEvent } from '@ptp/lab-contract';
import type { PixelJobRequest, PixelJobResult } from '@ptp/lab-contract/pixel';
import { mergeReferenceShotOverrides } from '@ptp/physics';
import { PtpPixelClient } from '../../site/src/runtime/pixel-client.ts';
import { readAndConsumeHandoff } from '../../site/src/runtime/lab-runtime.ts';

class FakeWorker {
  readonly posted: PixelJobRequest[] = [];
  terminated = false;
  private listeners = new Map<string, Set<(ev: unknown) => void>>();

  addEventListener(type: string, fn: (ev: unknown) => void) {
    let set = this.listeners.get(type);
    if (!set) {
      set = new Set();
      this.listeners.set(type, set);
    }
    set.add(fn);
  }

  postMessage(msg: PixelJobRequest) {
    this.posted.push(msg);
  }

  emitMessage(data: PixelJobResult) {
    for (const fn of this.listeners.get('message') ?? []) fn({ data });
  }

  emitError(message: string) {
    for (const fn of this.listeners.get('error') ?? []) fn({ message });
  }

  terminate() {
    this.terminated = true;
  }
}

describe('PtpPixelClient cross-mount generations, bounded crash recovery, and storage guards', () => {
  it('accepts seq=1 immediately after eviction/remount and drops late replies from the old generation (P1-5)', () => {
    const workers: FakeWorker[] = [];
    const client = new PtpPixelClient({
      poolSize: 1,
      workerFactory: () => {
        const w = new FakeWorker();
        workers.push(w);
        return w as unknown as Worker;
      },
    });

    const labId: LabId = 'ch8.hdrplus-merge';

    // Mount 1: advance seq to 4, leave seq 5 in flight
    const m1 = client.createScopedClient(labId);
    const m1Results: number[] = [];
    m1.client.onResult((r) => m1Results.push(r.seq));
    m1.client.registerAsset('hdrplus:active', [{ key: 'f0', buffer: new ArrayBuffer(16), w: 2, h: 2, format: 'rgbf32' }]);
    m1.client.submit({ labId, op: 'hdrplus.merge', seq: 4, assetKey: 'hdrplus:active' });
    const w = workers[0]!;
    const job4 = w.posted.find((m) => m.t === 'job' && m.seq === 4)!;
    expect(job4.t).toBe('job');
    w.emitMessage({ t: 'done', jobId: (job4 as { jobId: number }).jobId, labId, op: 'hdrplus.merge', seq: 4, ms: 5, outputs: [] });
    expect(m1Results).toEqual([4]);

    // Submit seq=5 (stays in flight during eviction!)
    m1.client.submit({ labId, op: 'hdrplus.merge', seq: 5, assetKey: 'hdrplus:active' });
    const job5 = w.posted.find((m) => m.t === 'job' && m.seq === 5) as { jobId: number };

    // Evict Mount 1 -> bumps generation, clears master cached asset, broadcasts dispose with assetKey
    m1.release();
    expect(client.getCachedAssetKeys()).toEqual([]);
    expect(w.posted.some((m) => m.t === 'dispose' && m.labId === labId && m.assetKey === 'hdrplus:active')).toBe(true);

    // Mount 2: starts fresh at seq=1 -> MUST be accepted on very first draw!
    const m2 = client.createScopedClient(labId);
    const m2Results: number[] = [];
    m2.client.onResult((r) => m2Results.push(r.seq));
    m2.client.submit({ labId, op: 'hdrplus.merge', seq: 1, assetKey: 'hdrplus:active' });

    // Late reply from Mount 1's in-flight job5 arrives first -> MUST be silently dropped!
    w.emitMessage({ t: 'done', jobId: job5.jobId, labId, op: 'hdrplus.merge', seq: 5, ms: 8, outputs: [] });
    expect(m1Results).toEqual([4]);
    expect(m2Results).toEqual([]);

    // Now Mount 2's seq=1 finishes -> MUST be accepted immediately!
    const jobM2 = w.posted.find((m) => m.t === 'job' && m.seq === 1) as { jobId: number };
    expect(jobM2.jobId).toBeGreaterThan(job5.jobId);
    w.emitMessage({ t: 'done', jobId: jobM2.jobId, labId, op: 'hdrplus.merge', seq: 1, ms: 4, outputs: [] });
    expect(m2Results).toEqual([1]);

    client.terminateAll();
  });

  it('bounds Worker crash rebuilds (zero idle crash loop) and emits WORKER_FAILED after 2 failures (P2-10)', () => {
    const workers: FakeWorker[] = [];
    const logs: Omit<LogEvent, 'ts'>[] = [];
    const failedEvents: Array<{ labId: LabId; op: string; reason: string }> = [];

    const client = new PtpPixelClient({
      poolSize: 1,
      maxRebuilds: 2,
      log: (e) => logs.push(e),
      workerFactory: () => {
        const w = new FakeWorker();
        workers.push(w);
        return w as unknown as Worker;
      },
    });
    client.onWorkerFailed((info) => failedEvents.push(info));

    // Submit 1st job and crash worker
    client.submit({ labId: 'ch9.dct-jpeg', op: 'jpeg.image', seq: 1 });
    expect(workers.length).toBe(1);
    workers[0]!.emitError('Chunk load failed');
    // Crash with active job -> rebuilds=1, slot stays dormant until next work (only 1 rebuild spawned if pending)
    expect(workers.length).toBe(2);

    // Idle crash with NO pending work -> MUST NOT spawn an endless replacement loop!
    workers[1]!.emitError('Idle chunk error');
    expect(workers.length).toBe(2);

    // 2nd job fails -> triggers WORKER_FAILED and disables slot permanently
    client.submit({ labId: 'ch9.dct-jpeg', op: 'jpeg.image', seq: 2 });
    expect(workers.length).toBe(3);
    workers[2]!.emitError('Still broken');
    expect(workers.length).toBe(3); // Capped at maxRebuilds=2 -> disabled!
    expect(failedEvents.length).toBeGreaterThanOrEqual(1);
    expect(failedEvents[0]!.labId).toBe('ch9.dct-jpeg');
    expect(logs.some((e) => e.code === 'WORKER_FAILED')).toBe(true);

    client.terminateAll();
  });

  it('enforces 32 KiB cap, non-future finite timestamp, and target route validation on ptp:labstate:v1 handoff & cleans corrupt chain overrides (P2-14)', () => {
    const store = new Map<string, string>();
    const fakeSession = {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => store.set(k, v),
      removeItem: (k: string) => store.delete(k),
    };
    vi.stubGlobal('sessionStorage', fakeSession);
    try {
      const now = 1_700_000_000_000;

      // 1. Oversized (> 32 KiB) rejected
      store.set('ptp:labstate:v1', JSON.stringify({ v: 1, ts: now - 1000, route: '/ch02-lens-optics/', labs: { pad: 'x'.repeat(35_000) } }));
      expect(readAndConsumeHandoff('/en/ch02-lens-optics/', now)).toEqual({});

      // 2. Future timestamp rejected
      store.set('ptp:labstate:v1', JSON.stringify({ v: 1, ts: now + 5000, route: '/ch02-lens-optics/', labs: { 'ch2.airy-mtf': { params: { fNumber: 8 } } } }));
      expect(readAndConsumeHandoff('/en/ch02-lens-optics/', now)).toEqual({});

      // 3. Route mismatch rejected
      store.set('ptp:labstate:v1', JSON.stringify({ v: 1, ts: now - 1000, route: '/ch03-aperture-af-is/', labs: { 'ch2.airy-mtf': { params: { fNumber: 8 } } } }));
      expect(readAndConsumeHandoff('/en/ch02-lens-optics/', now)).toEqual({});

      // 4. Valid bilingual mirror handoff accepted & consumed once
      store.set('ptp:labstate:v1', JSON.stringify({ v: 1, ts: now - 1000, route: '/ch02-lens-optics/', labs: { 'ch2.airy-mtf': { params: { fNumber: 8 } } } }));
      expect(readAndConsumeHandoff('/en/ch02-lens-optics/', now)).toEqual({ 'ch2.airy-mtf': { params: { fNumber: 8 } } });
      expect(store.has('ptp:labstate:v1')).toBe(false);
    } finally {
      vi.unstubAllGlobals();
    }

    // Corrupt persisted override merges cleanly via @ptp/physics SSOT
    expect(mergeReferenceShotOverrides('not-an-object', { fNumber: 4, iso: 400 })).toEqual({ fNumber: 4, iso: 400 });
    expect(mergeReferenceShotOverrides({ fNumber: 9999, bogus: true }, { wbK: 5000 })).toEqual({ wbK: 5000 });
  });
});
