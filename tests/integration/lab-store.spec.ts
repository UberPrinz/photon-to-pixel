import { describe, expect, it, vi } from 'vitest';
import type { LabManifest, LogEvent } from '@ptp/lab-contract';
import { createLabStore, formatReadoutValue } from '../../site/src/runtime/lab-store.ts';

interface TestParams {
  x: number;
  mode: 'a' | 'b';
  flag: boolean;
}

interface TestReadouts {
  doubled: number;
  inv: number;
}

const testManifest: LabManifest<TestParams, TestReadouts> = {
  id: 'ch1.blackbody-spectrum',
  code: 'L1.1',
  chapter: 1,
  titleKey: 'test.title',
  summaryKey: 'test.summary',
  engines: ['c2d'],
  params: {
    x: {
      type: 'number',
      labelKey: 'p.x',
      default: 5,
      min: 0,
      max: 10,
      step: 0.5,
      unit: 'mm',
      detents: [5],
    },
    mode: {
      type: 'enum',
      labelKey: 'p.mode',
      default: 'a',
      options: ['a', 'b'],
      optionKeys: { a: 'opt.a', b: 'opt.b' },
    },
    flag: {
      type: 'bool',
      labelKey: 'p.flag',
      default: false,
    },
  },
  readouts: [
    {
      id: 'doubled',
      labelKey: 'r.doubled',
      unit: 'mm',
      format: (v) => `${v.toFixed(1)} mm`,
      kernel: 'optics/test#doubled',
    },
    {
      id: 'inv',
      labelKey: 'r.inv',
      unit: 'none',
      format: (v) => v.toFixed(3),
      kernel: 'optics/test#inv',
    },
  ],
  presets: [
    {
      id: 'p1',
      labelKey: 'pre.1',
      values: { x: 8, mode: 'b' },
      tour: {
        loops: 2,
        steps: [
          { atMs: 10, values: { x: 2 } },
          { atMs: 20, values: { x: 9 } },
        ],
      },
    },
    {
      id: 'p2',
      labelKey: 'pre.2',
      values: { flag: true },
      resetOthers: false,
    },
  ],
  derive(p) {
    return {
      doubled: p.x * 2,
      inv: p.x === 0 ? Number.POSITIVE_INFINITY : 1 / p.x,
    };
  },
  budget: { gpuBytes: 0, worker: false },
};

describe('LabStore contract & tour governance', () => {
  it('clamps out-of-range numbers, snaps to step, rejects invalid types/keys, and warns cleanly', () => {
    const logs: Omit<LogEvent, 'ts'>[] = [];
    const store = createLabStore(testManifest, undefined, { log: (e) => logs.push(e) });

    store.set({ x: 99 }, 'input');
    expect(store.get().x).toBe(10);
    expect(store.readouts().doubled).toBe(20);

    store.set({ x: 2.3 }, 'input');
    expect(store.get().x).toBe(2.5);

    // Invalid key and invalid enum should be ignored with warnings
    store.set({ mode: 'invalid' as 'a', unknownKey: 123 } as Partial<TestParams>, 'input');
    expect(store.get().mode).toBe('a');
    expect(logs.some((e) => e.code === 'PARAM_CLAMPED')).toBe(true);
    expect(logs.some((e) => e.code === 'PARAM_REJECTED')).toBe(true);
    store.dispose();
  });

  it('guards non-finite readouts with em-dash and logs READOUT_NONFINITE', () => {
    const logs: Omit<LogEvent, 'ts'>[] = [];
    const store = createLabStore(testManifest, undefined, { log: (e) => logs.push(e) });

    store.set({ x: 0 }, 'input');
    const formatted = formatReadoutValue(store.readouts().inv, (v) => v.toFixed(2), testManifest.id, 'inv', (e) => logs.push(e));
    expect(formatted).toBe('—');
    expect(logs.some((e) => e.code === 'READOUT_NONFINITE')).toBe(true);
    store.dispose();
  });

  it('stops guided tour immediately on user input and disables tour under reducedMotion', () => {
    vi.useFakeTimers();
    try {
      const store = createLabStore(testManifest);
      store.applyPreset('p1');
      expect(store.isTourRunning()).toBe(true);

      vi.advanceTimersByTime(12);
      expect(store.get().x).toBe(2);

      // User input must interrupt tour immediately
      store.set({ x: 6 }, 'input');
      expect(store.isTourRunning()).toBe(false);
      vi.advanceTimersByTime(1000);
      expect(store.get().x).toBe(6);

      // Reduced motion disables tour start
      store.setReducedMotion(true);
      store.applyPreset('p1');
      expect(store.isTourRunning()).toBe(false);

      // Snapshot & restore round-trip
      const snap = store.snapshot();
      store.reset();
      expect(store.get().x).toBe(5);
      store.restore(snap);
      expect(store.get().x).toBe(8);
      store.dispose();
    } finally {
      vi.useRealTimers();
    }
  });
});
