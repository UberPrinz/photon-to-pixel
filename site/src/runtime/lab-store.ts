import type {
  I18nKey,
  LabChangeOrigin,
  LabId,
  LabSnapshot,
  LabStore,
  LogFn,
  ParamSpec,
  ParamValue,
  PresetDef,
} from '@ptp/lab-contract';
import { logEvent } from './log';

export interface LabStoreManifest<P extends Record<string, ParamValue>, R, K extends string = I18nKey> {
  readonly id: LabId;
  readonly params: { [Key in keyof P]: ParamSpec<P[Key], K> };
  readonly presets: readonly (PresetDef<P, K> | undefined)[];
  derive(params: Readonly<P>): R;
}

export interface CreateLabStoreOptions {
  log?: LogFn;
  reducedMotion?: boolean;
}

export interface ManagedLabStore<P, R> extends LabStore<P, R> {
  stopTour(): void;
  setReducedMotion(on: boolean): void;
  isTourRunning(): boolean;
  dispose(): void;
}

function defaultsFromManifest<P extends Record<string, ParamValue>, R, K extends string>(
  manifest: LabStoreManifest<P, R, K>,
): P {
  const out: Record<string, ParamValue> = {};
  for (const [key, spec] of Object.entries(manifest.params) as [string, ParamSpec][]) {
    out[key] = spec.default;
  }
  return out as P;
}

function snapNumber(spec: Extract<ParamSpec, { type: 'number' }>, raw: number): { value: number; clamped: boolean } {
  const clampedVal = Math.min(spec.max, Math.max(spec.min, raw));
  const clamped = clampedVal !== raw;
  const step = spec.step > 0 ? spec.step : 1;
  const steps = Math.round((clampedVal - spec.min) / step);
  let snapped = spec.min + steps * step;
  // Eliminate IEEE-754 decimal drift (e.g. 0.30000000000000004)
  snapped = Number(snapped.toPrecision(12));
  snapped = Math.min(spec.max, Math.max(spec.min, snapped));

  if (spec.detents && spec.detents.length > 0) {
    for (const d of spec.detents) {
      if (Math.abs(snapped - d) <= step * 0.5001) {
        snapped = d;
        break;
      }
    }
  }
  return { value: snapped, clamped };
}

export function formatReadoutValue<V>(value: V, format: (v: V) => string, labId?: string, readoutId?: string, log: LogFn = logEvent): string {
  if (typeof value === 'number' && !Number.isFinite(value)) {
    log({
      level: 'warn',
      code: 'READOUT_NONFINITE',
      context: { labId, readoutId, value: String(value) },
    });
    return '—';
  }
  try {
    const out = format(value);
    if (out.includes('NaN') || out.includes('Infinity')) {
      log({
        level: 'warn',
        code: 'READOUT_NONFINITE',
        context: { labId, readoutId, output: out },
      });
      return '—';
    }
    return out;
  } catch {
    return '—';
  }
}

export function createLabStore<P extends Record<string, ParamValue>, R, K extends string = I18nKey>(
  manifest: LabStoreManifest<P, R, K>,
  initial?: Partial<P>,
  options: CreateLabStoreOptions = {},
): ManagedLabStore<P, R> {
  const log = options.log ?? logEvent;
  let reducedMotion = options.reducedMotion ?? false;
  let current: P = defaultsFromManifest(manifest);
  const warnedKeys = new Set<string>();
  const subscribers = new Set<(params: Readonly<P>, readouts: Readonly<R>, changedKeys: readonly (keyof P)[]) => void>();

  let tourTimers: ReturnType<typeof setTimeout>[] = [];
  let tourActive = false;

  const warnOncePerReason = (dedupeKey: string, code: string, context: Record<string, unknown>) => {
    if (warnedKeys.has(dedupeKey)) return;
    warnedKeys.add(dedupeKey);
    log({ level: 'warn', code, labId: manifest.id, context });
  };

  const computeReadouts = (params: P): R => {
    const res = manifest.derive(Object.freeze({ ...params }));
    if (res && typeof res === 'object') {
      for (const [k, v] of Object.entries(res as Record<string, unknown>)) {
        if (typeof v === 'number' && !Number.isFinite(v)) {
          warnOncePerReason(`nonfinite:${k}`, 'READOUT_NONFINITE', { readout: k, value: String(v) });
        }
      }
    }
    return res;
  };

  let derived: R = computeReadouts(current);

  const stopTour = () => {
    if (!tourActive && tourTimers.length === 0) return;
    for (const id of tourTimers) clearTimeout(id);
    tourTimers = [];
    tourActive = false;
  };

  const applyPatch = (patch: Partial<P>, origin: LabChangeOrigin): void => {
    if (origin !== 'tour') {
      stopTour();
    }
    const changed: (keyof P)[] = [];
    const next: Record<string, ParamValue> = { ...current };

    for (const [key, raw] of Object.entries(patch as Record<string, unknown>)) {
      if (!Object.hasOwn(manifest.params, key)) {
        warnOncePerReason(`unknown:${key}`, 'PARAM_REJECTED', { param: key, rawValue: raw, reason: 'unknown_key' });
        continue;
      }
      const spec = (manifest.params as Record<string, ParamSpec>)[key]!;
      let applied: ParamValue;

      if (spec.type === 'number') {
        if (typeof raw !== 'number' || !Number.isFinite(raw)) {
          warnOncePerReason(`type:${key}`, 'PARAM_REJECTED', { param: key, rawValue: raw, reason: 'expected_finite_number' });
          continue;
        }
        const snapped = snapNumber(spec, raw);
        applied = snapped.value;
        if (snapped.clamped) {
          warnOncePerReason(`clamp:${key}`, 'PARAM_CLAMPED', {
            param: key,
            rawValue: raw,
            appliedValue: applied,
            reason: 'out_of_range',
          });
        }
      } else if (spec.type === 'enum') {
        if (typeof raw !== 'string' || !spec.options.includes(raw)) {
          warnOncePerReason(`enum:${key}:${String(raw)}`, 'PARAM_REJECTED', {
            param: key,
            rawValue: raw,
            appliedValue: current[key],
            reason: 'invalid_enum_option',
          });
          continue;
        }
        applied = raw;
      } else {
        if (typeof raw !== 'boolean') {
          warnOncePerReason(`bool:${key}`, 'PARAM_REJECTED', {
            param: key,
            rawValue: raw,
            appliedValue: current[key],
            reason: 'expected_boolean',
          });
          continue;
        }
        applied = raw;
      }

      if (next[key] !== applied) {
        next[key] = applied;
        changed.push(key as keyof P);
      }
    }

    if (changed.length === 0) return;
    current = next as P;
    derived = computeReadouts(current);
    const frozenP = Object.freeze({ ...current });
    const frozenR = Object.freeze({ ...derived });
    for (const fn of subscribers) {
      fn(frozenP, frozenR, changed);
    }
  };

  if (initial) {
    applyPatch(initial, 'restore');
  }

  return {
    get() {
      return Object.freeze({ ...current });
    },
    readouts() {
      return Object.freeze({ ...derived });
    },
    set(patch, origin) {
      applyPatch(patch, origin);
    },
    applyPreset(id) {
      const preset = manifest.presets.find((p) => p?.id === id);
      if (!preset) {
        warnOncePerReason(`preset:${id}`, 'PRESET_NOT_FOUND', { presetId: id });
        return;
      }
      stopTour();
      const base = (preset.resetOthers ?? true) ? defaultsFromManifest(manifest) : current;
      applyPatch({ ...base, ...preset.values }, 'preset');

      // Guided tour: strictly <= 2 loops, skipped under prefers-reduced-motion
      if (preset.tour && preset.tour.steps.length > 0 && !reducedMotion) {
        const loops = Math.min(2, Math.max(1, preset.tour.loops ?? 2));
        const steps = preset.tour.steps;
        const cycleDuration = steps.reduce((acc, s) => Math.max(acc, s.atMs), 0) + 400;
        tourActive = true;
        for (let loop = 0; loop < loops; loop++) {
          for (const step of steps) {
            const delay = loop * cycleDuration + step.atMs;
            const handle = setTimeout(() => {
              if (!tourActive) return;
              applyPatch(step.values, 'tour');
            }, delay);
            tourTimers.push(handle);
          }
        }
        const finishHandle = setTimeout(() => {
          stopTour();
        }, loops * cycleDuration + 20);
        tourTimers.push(finishHandle);
      }
    },
    reset() {
      stopTour();
      applyPatch(defaultsFromManifest(manifest), 'preset');
    },
    subscribe(fn) {
      subscribers.add(fn);
      return () => {
        subscribers.delete(fn);
      };
    },
    snapshot(): LabSnapshot {
      return { params: { ...current } };
    },
    restore(data: unknown) {
      if (!data || typeof data !== 'object') return;
      const obj = data as { params?: unknown };
      if (!obj.params || typeof obj.params !== 'object' || Array.isArray(obj.params)) return;
      applyPatch(obj.params as Partial<P>, 'restore');
    },
    stopTour,
    setReducedMotion(on: boolean) {
      reducedMotion = on;
      if (on) stopTour();
    },
    isTourRunning() {
      return tourActive;
    },
    dispose() {
      stopTour();
      subscribers.clear();
    },
  };
}
