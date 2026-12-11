import type {
  CapabilityTier,
  FallbackReason,
  LabContext,
  LabId,
  LabState,
  LabStateHandoff,
  LabView,
  Locale,
  ParamSpec,
  ParamValue,
  RenderSurface,
  ThemeMode,
} from '@ptp/lab-contract';
import { LAB_LOADERS, type AnyLabManifest, type LabModule } from '../labs/registry';
import type { I18nKey } from '../i18n/zh';
import { createLabStore, formatReadoutValue, type ManagedLabStore } from './lab-store';
import { ensureShaderKernels, getGpuHub, type ContextLostReason } from './gpu-hub';
import { getPixelClient } from './pixel-client';
import { FrameScheduler } from './scheduler';
import { getThemeBlock } from './theme-block';
import { logEvent } from './log';
import {
  normalizeMirrorRoute,
  safeLocalGet,
  safeLocalSet,
  safeSessionGet,
  safeSessionRemove,
  safeSessionSet,
} from './storage';

const RUNTIME_STRINGS: Record<Locale, Record<string, string>> = {
  zh: {
    'lab.statusLive': 'WebGL2 实时求解',
    'lab.statusLiveC2d': '实时物理求解',
    'lab.statusStatic': '静态降级图（CPU 读数实时）',
    'lab.fallback.NO_WEBGL2': '当前环境无 WebGL2，已切换高清降级图，控件与物理读数仍由 CPU 实时驱动。',
    'lab.fallback.CHUNK_LOAD': '实验台模块加载失败，已保留静态预览与默认读数。',
    'lab.fallback.SHADER_COMPILE': '着色器编译异常，已安全切换至静态预览。',
    'lab.fallback.CONTEXT_LOST': 'WebGL2 上下文短暂丢失，正在恢复…',
    'lab.fallback.CONTEXT_LOST_REPEAT': 'GPU 上下文连续丢失或恢复超时，本会话已稳定降级为静态模式。',
    'lab.fallback.LAB_EXCEPTION': '实验台渲染异常，已安全隔离并保留读数。',
    'lab.fallback.WORKER_FAILED': '像素计算线程异常或超时，已保留上一帧画面与实时 CPU 读数。',
    'lab.ch4.shutter.state.slitOnly': '仅狭缝扫描',
    'lab.ch3.pdaf.state.oneShot': '单次合焦',
    'lab.ch3.pdaf.state.steps': '{v} 步',
    'lab.ch4.rolling.state.bands': '{v} 条',
    'lab.ch6.blc.state.neutral': '中性 {v}×',
    'lab.ch6.blc.state.magenta': '{v}× 偏洋红',
    'lab.ch8.gamma.state.codes': '{v} 阶',
  },
  en: {
    'lab.statusLive': 'WebGL2 Live Solver',
    'lab.statusLiveC2d': 'Live Physics Solver',
    'lab.statusStatic': 'Static Fallback (Live CPU Readouts)',
    'lab.fallback.NO_WEBGL2': 'WebGL2 is unavailable here; showing high-resolution fallback imagery while CPU readouts remain live.',
    'lab.fallback.CHUNK_LOAD': 'Failed to load interactive lab module; showing static preview and SSR readouts.',
    'lab.fallback.SHADER_COMPILE': 'Shader compilation failed; switched safely to static preview.',
    'lab.fallback.CONTEXT_LOST': 'WebGL2 context lost temporarily; attempting recovery…',
    'lab.fallback.CONTEXT_LOST_REPEAT': 'GPU context lost repeatedly or recovery timed out; locked to static mode for this session.',
    'lab.fallback.LAB_EXCEPTION': 'Interactive lab encountered an error and has been safely isolated.',
    'lab.fallback.WORKER_FAILED': 'Pixel worker failed or timed out; preserving last valid frame and live CPU readouts.',
    'lab.ch4.shutter.state.slitOnly': 'Slit Only',
    'lab.ch3.pdaf.state.oneShot': '1-Shot Lock',
    'lab.ch3.pdaf.state.steps': '{v} steps',
    'lab.ch4.rolling.state.bands': '{v} cyc',
    'lab.ch6.blc.state.neutral': 'Neutral {v}×',
    'lab.ch6.blc.state.magenta': '{v}× Magenta',
    'lab.ch8.gamma.state.codes': '{v} codes',
  },
};

const CAPS_KEY = 'ptp:caps:v1';
const CHAIN_KEY = 'ptp:chain:v1';
const HANDOFF_KEY = 'ptp:labstate:v1';
const HANDOFF_TTL_MS = 10 * 60 * 1000;
const MAX_HANDOFF_BYTES = 32 * 1024;
const MOUNT_TIMEOUT_MS = 5000;
const CHUNK_RETRY_DELAY_MS = 2000;

type MergeOverridesFn = (persisted: unknown, incoming: unknown) => Record<string, number>;
let cachedMergeOverrides: MergeOverridesFn | null = null;

function fallbackMergeOverrides(persisted: unknown, incoming: unknown): Record<string, number> {
  const out: Record<string, number> = {};
  const apply = (src: unknown) => {
    if (!src || typeof src !== 'object' || Array.isArray(src)) return;
    const o = src as Record<string, unknown>;
    if (typeof o.fNumber === 'number' && Number.isFinite(o.fNumber) && o.fNumber >= 1 && o.fNumber <= 64) {
      out.fNumber = Number(o.fNumber.toFixed(2));
    }
    if (typeof o.shutter_s === 'number' && Number.isFinite(o.shutter_s) && o.shutter_s >= 1 / 32000 && o.shutter_s <= 30) {
      out.shutter_s = Number(o.shutter_s.toFixed(6));
    }
    if (typeof o.iso === 'number' && Number.isFinite(o.iso) && o.iso >= 25 && o.iso <= 409600) {
      out.iso = Math.round(o.iso);
    }
    if (typeof o.wbK === 'number' && Number.isFinite(o.wbK) && o.wbK >= 2000 && o.wbK <= 12000) {
      out.wbK = Math.round(o.wbK);
    }
  };
  apply(persisted);
  apply(incoming);
  return out;
}

function persistChainOverride(
  labId: LabId,
  params: Readonly<Record<string, ParamValue>>,
  changedKeys: readonly string[],
): void {
  const patch: Record<string, number> = {};

  if (
    changedKeys.includes('fNumber')
    && (
      labId === 'ch2.raytrace-double-gauss'
      || labId === 'ch2.airy-mtf'
      || labId === 'ch3.iris-bokeh'
      || labId === 'ch4.metering-equivalence'
      || labId === 'ch4.focal-plane-shutter'
    )
    && typeof params.fNumber === 'number'
    && params.fNumber >= 1
    && params.fNumber <= 64
  ) {
    patch.fNumber = Number(params.fNumber.toFixed(2));
  }

  if (
    changedKeys.includes('exposure_ms')
    && (labId === 'ch4.focal-plane-shutter' || labId === 'ch4.rolling-global')
    && typeof params.exposure_ms === 'number'
  ) {
    const s = params.exposure_ms / 1000;
    if (s >= 1 / 32000 && s <= 30) patch.shutter_s = Number(s.toFixed(6));
  }

  if (
    changedKeys.includes('exposure_s')
    && labId === 'ch5.dcg-ptc'
    && typeof params.exposure_s === 'number'
    && params.exposure_s >= 1 / 32000
    && params.exposure_s <= 30
  ) {
    patch.shutter_s = Number(params.exposure_s.toFixed(6));
  }

  if (
    changedKeys.includes('iso')
    && labId === 'ch5.dcg-ptc'
    && typeof params.iso === 'number'
    && params.iso >= 25
    && params.iso <= 409600
  ) {
    patch.iso = Math.round(params.iso);
  }

  if (
    (changedKeys.includes('illuminant_K') && labId === 'ch7.ccm-noise' && typeof params.illuminant_K === 'number')
    || (changedKeys.includes('temperature_K') && labId === 'ch1.blackbody-spectrum' && typeof params.temperature_K === 'number')
  ) {
    const k = labId === 'ch7.ccm-noise' ? (params.illuminant_K as number) : (params.temperature_K as number);
    if (k >= 2000 && k <= 12000) patch.wbK = Math.round(k);
  }

  if (Object.keys(patch).length === 0) return;

  // Read existing chain safely; corrupted JSON resets to {} so valid new overrides always overwrite bad storage!
  let persisted: unknown = {};
  const raw = safeLocalGet(CHAIN_KEY);
  if (raw) {
    try {
      persisted = JSON.parse(raw);
    } catch {
      logEvent({ level: 'warn', code: 'CHAIN_OVERRIDE_CORRUPT_RECOVERED', labId });
      persisted = {};
    }
  }

  const mergeFn = cachedMergeOverrides ?? fallbackMergeOverrides;
  const merged = mergeFn(persisted, patch);
  if (safeLocalSet(CHAIN_KEY, JSON.stringify(merged))) {
    window.dispatchEvent(new CustomEvent('ptp:chainchange'));
  }
}

interface StoredHandoffPayload extends LabStateHandoff {
  route?: string;
}

interface LabInstance {
  labId: LabId;
  root: HTMLElement;
  state: LabState;
  manifest: AnyLabManifest | null;
  store: ManagedLabStore<Record<string, ParamValue>, Record<string, unknown>> | null;
  view: LabView<Record<string, ParamValue>, Record<string, unknown>, I18nKey> | null;
  surface: RenderSurface | null;
  releaseScopedPixel: (() => void) | null;
  inViewport: boolean;
  retries: number;
  lastSuspendedAt: number;
  loadPromise: Promise<void> | null;
}

export interface LabRuntimeController {
  readonly tier: CapabilityTier;
  readonly initialReady: Promise<void>;
  setTheme(theme: ThemeMode): void;
  captureHandoffSnapshot(targetRoute?: string): StoredHandoffPayload;
  disposeAll(): void;
}

function detectCapabilityTier(): CapabilityTier {
  if (typeof window === 'undefined') return 'static';
  const cached = safeSessionGet(CAPS_KEY);
  if (cached) {
    try {
      const parsed = JSON.parse(cached) as { tier?: CapabilityTier };
      if (parsed.tier === 'full' || parsed.tier === 'lite' || parsed.tier === 'static') {
        return parsed.tier;
      }
    } catch {
      // Ignore corrupt cached capability string
    }
  }

  let hasWebGL2 = false;
  let renderer = 'none';
  try {
    const testCanvas = document.createElement('canvas');
    const gl = testCanvas.getContext('webgl2');
    if (gl) {
      hasWebGL2 = true;
      const ext = gl.getExtension('WEBGL_debug_renderer_info');
      if (ext) {
        renderer = String(gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) ?? 'masked');
      }
      gl.getExtension('WEBGL_lose_context')?.loseContext();
    }
  } catch {
    hasWebGL2 = false;
  }

  const coarse = typeof window.matchMedia === 'function' && window.matchMedia('(pointer: coarse)').matches;
  const cores = navigator.hardwareConcurrency ?? 4;
  const mem = (navigator as Navigator & { deviceMemory?: number }).deviceMemory ?? 8;

  const tier: CapabilityTier = !hasWebGL2
    ? 'static'
    : (coarse || cores < 4 || mem <= 4)
      ? 'lite'
      : 'full';

  const reducedMotion = typeof window.matchMedia === 'function'
    && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  logEvent({
    level: 'info',
    code: 'CAPS_DETECTED',
    context: { webgl2: hasWebGL2, renderer, tier, reducedMotion, dpr: window.devicePixelRatio || 1 },
  });

  safeSessionSet(CAPS_KEY, JSON.stringify({ tier }));
  return tier;
}

function byteLengthUtf8(str: string): number {
  if (typeof TextEncoder !== 'undefined') {
    return new TextEncoder().encode(str).byteLength;
  }
  return str.length * 2;
}

export function readAndConsumeHandoff(
  currentPathname: string = typeof window !== 'undefined' ? window.location.pathname : '/',
  now: number = Date.now(),
): Partial<Record<LabId, { params: Record<string, unknown> }>> {
  const raw = safeSessionGet(HANDOFF_KEY);
  if (!raw) return {};
  safeSessionRemove(HANDOFF_KEY);

  if (byteLengthUtf8(raw) > MAX_HANDOFF_BYTES) {
    logEvent({ level: 'warn', code: 'HANDOFF_REJECTED', context: { reason: 'exceeds_32kib' } });
    return {};
  }
  try {
    const parsed = JSON.parse(raw) as StoredHandoffPayload;
    if (
      !parsed
      || typeof parsed !== 'object'
      || parsed.v !== 1
      || typeof parsed.ts !== 'number'
      || !Number.isFinite(parsed.ts)
      || parsed.ts > now
      || now - parsed.ts > HANDOFF_TTL_MS
    ) {
      logEvent({ level: 'warn', code: 'HANDOFF_REJECTED', context: { reason: 'invalid_version_or_ts' } });
      return {};
    }
    if (typeof parsed.route === 'string') {
      const expectedRoute = normalizeMirrorRoute(currentPathname);
      const payloadRoute = normalizeMirrorRoute(parsed.route);
      if (payloadRoute !== expectedRoute) {
        logEvent({
          level: 'warn',
          code: 'HANDOFF_REJECTED',
          context: { reason: 'route_mismatch', expectedRoute, payloadRoute },
        });
        return {};
      }
    }
    if (!parsed.labs || typeof parsed.labs !== 'object' || Array.isArray(parsed.labs)) {
      return {};
    }
    return parsed.labs;
  } catch {
    logEvent({ level: 'warn', code: 'HANDOFF_REJECTED', context: { reason: 'invalid_json' } });
    return {};
  }
}

export interface ParsedDeepLink {
  anchorId: string;
  presetId: string | null;
}

export function parseDeepLinkHash(rawHash: string): ParsedDeepLink | null {
  if (!rawHash || rawHash === '#') return null;
  const trimmed = rawHash.startsWith('#') ? rawHash.slice(1) : rawHash;
  const qIdx = trimmed.indexOf('?');
  const anchorPart = qIdx >= 0 ? trimmed.slice(0, qIdx) : trimmed;
  const queryPart = qIdx >= 0 ? trimmed.slice(qIdx + 1) : '';
  if (!/^[A-Za-z0-9._:-]+$/.test(anchorPart)) return null;
  let presetId: string | null = null;
  if (queryPart) {
    const sp = new URLSearchParams(queryPart);
    const p = sp.get('preset');
    if (p && /^[A-Za-z0-9._-]+$/.test(p)) {
      presetId = p;
    }
  }
  return { anchorId: anchorPart, presetId };
}

export function initLabRuntime(locale: Locale, initialTheme: ThemeMode): LabRuntimeController {
  const tier = detectCapabilityTier();
  const dict: Record<string, string> = RUNTIME_STRINGS[locale];
  const t = (key: I18nKey): string => dict[key] ?? RUNTIME_STRINGS[locale][key] ?? key;
  const handoff = readAndConsumeHandoff();
  let currentTheme: ThemeMode = initialTheme;

  const reducedQuery = typeof window !== 'undefined' && typeof window.matchMedia === 'function'
    ? window.matchMedia('(prefers-reduced-motion: reduce)')
    : null;
  let reducedMotion = reducedQuery?.matches ?? false;

  const instances = new Map<LabId, LabInstance>();
  const pendingDeepLinkPresets = new Map<LabId, string>();
  const scheduler = new FrameScheduler(tier);
  const pixelClient = getPixelClient();
  let disposed = false;

  const hasValidHandoffFor = (labId: LabId): boolean => {
    const entry = handoff[labId];
    return Boolean(
      entry
      && typeof entry === 'object'
      && entry.params
      && typeof entry.params === 'object'
      && !Array.isArray(entry.params)
      && Object.keys(entry.params).length > 0,
    );
  };

  const clearFallbackUi = (inst: LabInstance) => {
    delete inst.root.dataset.fallbackReason;
    const needsGl = inst.manifest?.engines.includes('gl') ?? false;
    const badge = inst.root.querySelector<HTMLElement>('[data-lab-badge]');
    if (badge) {
      badge.textContent = needsGl ? t('lab.statusLive') : t('lab.statusLiveC2d');
    }
    const note = inst.root.querySelector<HTMLElement>('[data-lab-fallback-msg]');
    if (note) {
      note.textContent = '';
      note.hidden = true;
    }
  };

  const enterFallback = (inst: LabInstance, reason: FallbackReason) => {
    inst.root.dataset.fallbackReason = reason;
    transition(inst, 'fallback', reason);
    const badge = inst.root.querySelector<HTMLElement>('[data-lab-badge]');
    if (badge) badge.textContent = t('lab.statusStatic');
    const note = inst.root.querySelector<HTMLElement>('[data-lab-fallback-msg]');
    if (note) {
      const msgKey = `lab.fallback.${reason}` as I18nKey;
      note.textContent = t(msgKey);
      note.hidden = false;
    }
  };

  const unsubWorkerFailed = pixelClient.onWorkerFailed(({ labId }) => {
    const inst = instances.get(labId);
    if (!inst) return;
    // Preserve last valid rendered frame & live CPU readouts; show non-destructive WORKER_FAILED notice
    const note = inst.root.querySelector<HTMLElement>('[data-lab-fallback-msg]');
    if (note) {
      note.textContent = t('lab.fallback.WORKER_FAILED');
      note.hidden = false;
    }
    inst.root.dataset.workerFailed = 'true';
  });

  const unsubWorkerDone = pixelClient.onResult((res) => {
    const inst = instances.get(res.labId);
    if (!inst) return;
    const next = Number(inst.root.dataset.workerDone ?? '0') + 1;
    inst.root.dataset.workerDone = String(next);
    if (inst.root.dataset.workerFailed === 'true') {
      delete inst.root.dataset.workerFailed;
      const note = inst.root.querySelector<HTMLElement>('[data-lab-fallback-msg]');
      if (note && inst.state !== 'fallback') {
        note.textContent = '';
        note.hidden = true;
      }
    }
  });

  const hub = getGpuHub({
    tier,
    onEvictRequest: () => {
      // LRU eviction among Suspended labs
      let victim: LabInstance | null = null;
      for (const inst of instances.values()) {
        if (inst.state === 'suspended' && (!victim || inst.lastSuspendedAt < victim.lastSuspendedAt)) {
          victim = inst;
        }
      }
      if (!victim) return null;
      transition(victim, 'evicted', 'GPU_BUDGET_LRU');
      return victim.labId;
    },
    onSurfaceEvicted: (labId) => {
      // Strategy C LRU cap=3 evicted a dedicated GL surface -> detach view & scheduler cleanly
      const inst = instances.get(labId);
      if (inst && inst.state !== 'evicted') {
        transition(inst, 'evicted', 'GPU_CONTEXT_LRU');
      }
    },
    onContextLost: (labIds, repeated, reason?: ContextLostReason) => {
      for (const id of labIds) {
        const inst = instances.get(id);
        if (!inst) continue;
        try {
          inst.view?.onGpuLost();
        } catch (err) {
          logEvent({ level: 'error', code: 'LAB_EXCEPTION', labId: id, context: { phase: 'onGpuLost', err: String(err) } });
        }
        const fallbackReason: FallbackReason = (repeated || reason === 'CONTEXT_LOST_TIMEOUT')
          ? 'CONTEXT_LOST_REPEAT'
          : 'CONTEXT_LOST';
        enterFallback(inst, fallbackReason);
      }
    },
    onContextRestored: (labIds) => {
      for (const id of labIds) {
        const inst = instances.get(id);
        if (!inst || !inst.view) continue;
        hub.setContextLab(id);
        const restorePromise = (() => {
          try {
            return inst.view.onGpuRestored();
          } finally {
            hub.setContextLab(null);
          }
        })();
        restorePromise
          .then(() => {
            clearFallbackUi(inst);
            transition(inst, inst.inViewport ? 'active' : 'suspended', 'CONTEXT_RESTORED');
            // Render an immediate restored frame so pixels are valid right away
            if (inst.view) {
              hub.setContextLab(id);
              try {
                inst.view.render({ now: performance.now(), dt: 0, scale: inst.surface?.scale ?? 1 });
              } finally {
                hub.setContextLab(null);
              }
            }
            if (inst.inViewport) scheduler.requestFrame(id);
          })
          .catch((err) => {
            logEvent({ level: 'error', code: 'LAB_EXCEPTION', labId: id, context: { phase: 'onGpuRestored', err: String(err) } });
            enterFallback(inst, 'LAB_EXCEPTION');
          });
      }
    },
  });

  hub.setTheme(getThemeBlock(initialTheme));

  const transition = (inst: LabInstance, to: LabState, reason: string) => {
    const from = inst.state;
    if (from === to) return;
    inst.state = to;
    inst.root.dataset.state = to;

    // P2-20: Leaving `active` MUST immediately stop any running guided tour
    if (to !== 'active') {
      inst.store?.stopTour();
    }

    if (to === 'suspended') {
      inst.lastSuspendedAt = Date.now();
      try { inst.view?.suspend(); } catch { /* isolated */ }
    } else if (to === 'active') {
      try { inst.view?.resume(); } catch { /* isolated */ }
      scheduler.requestFrame(inst.labId);
    } else if (to === 'evicted') {
      scheduler.unregister(inst.labId);
      try { inst.view?.dispose(); } catch { /* isolated */ }
      inst.view = null;
      inst.surface = null;
      inst.releaseScopedPixel?.();
      inst.releaseScopedPixel = null;
      hub.release(inst.labId);
    }

    logEvent({
      level: to === 'fallback' ? 'warn' : 'info',
      code: 'LAB_STATE',
      labId: inst.labId,
      context: { from, to, reason, tier },
    });
  };

  const syncDomFromStore = (inst: LabInstance) => {
    if (!inst.manifest || !inst.store) return;
    const params = inst.store.get();
    const readouts = inst.store.readouts();

    // Update readouts
    for (const spec of inst.manifest.readouts) {
      const el = inst.root.querySelector<HTMLElement>(`[data-readout-id="${spec.id}"]`);
      if (el) {
        el.textContent = formatReadoutValue(
          readouts[spec.id],
          spec.format,
          inst.labId,
          spec.id,
          logEvent,
          (key) => t(key as I18nKey),
        );
      }
    }

    // Update control inputs & live numeric indicators
    for (const [key, spec] of Object.entries(inst.manifest.params) as [string, ParamSpec][]) {
      const val = params[key];
      if (spec.type === 'number' && typeof val === 'number') {
        const input = inst.root.querySelector<HTMLInputElement>(`input[data-param="${key}"]`);
        if (input) {
          input.value = String(val);
          const pct = ((val - spec.min) / Math.max(1e-9, spec.max - spec.min)) * 100;
          input.style.setProperty('--pct', `${pct.toFixed(1)}%`);
        }
        const valEl = inst.root.querySelector<HTMLElement>(`[data-param-val="${key}"]`);
        if (valEl) {
          const suffix = spec.unit === 'none'
            ? ''
            : spec.unit === 'pct'
              ? '%'
              : spec.unit === 'deg'
                ? '°'
                : spec.unit === 'x'
                  ? '×'
                  : spec.unit === 'um'
                    ? ' µm'
                    : spec.unit === 'cd/m2'
                      ? ' cd/m²'
                      : ` ${spec.unit}`;
          valEl.textContent = `${val}${suffix}`;
        }
      } else if (spec.type === 'enum' && typeof val === 'string') {
        const btns = inst.root.querySelectorAll<HTMLButtonElement>(`button[data-param="${key}"]`);
        for (const btn of btns) {
          btn.setAttribute('aria-pressed', btn.dataset.option === val ? 'true' : 'false');
        }
      } else if (spec.type === 'bool' && typeof val === 'boolean') {
        const input = inst.root.querySelector<HTMLInputElement>(`input[data-param="${key}"]`);
        if (input) input.checked = val;
      }
    }
  };

  const bindControls = (inst: LabInstance) => {
    if (!inst.manifest || !inst.store) return;
    const store = inst.store;
    const stopTourNow = () => store.stopTour();

    for (const [key, spec] of Object.entries(inst.manifest.params) as [string, ParamSpec][]) {
      if (spec.type === 'number') {
        const input = inst.root.querySelector<HTMLInputElement>(`input[data-param="${key}"]`);
        if (!input) continue;
        input.addEventListener('focus', stopTourNow);
        input.addEventListener('keydown', stopTourNow);
        input.addEventListener('pointerdown', () => {
          stopTourNow();
          scheduler.setInteracting(inst.labId, true);
        });
        input.addEventListener('pointerup', () => scheduler.setInteracting(inst.labId, false));
        input.addEventListener('pointercancel', () => scheduler.setInteracting(inst.labId, false));
        input.addEventListener('input', () => {
          store.set({ [key]: Number(input.value) }, 'input');
          persistChainOverride(inst.labId, store.get(), [key]);
        });
      } else if (spec.type === 'enum') {
        const btns = inst.root.querySelectorAll<HTMLButtonElement>(`button[data-param="${key}"]`);
        for (const btn of btns) {
          btn.addEventListener('focus', stopTourNow);
          btn.addEventListener('pointerdown', stopTourNow);
          btn.addEventListener('click', () => {
            if (btn.dataset.option) {
              store.set({ [key]: btn.dataset.option }, 'input');
            }
          });
        }
      } else if (spec.type === 'bool') {
        const input = inst.root.querySelector<HTMLInputElement>(`input[data-param="${key}"]`);
        if (!input) continue;
        input.addEventListener('focus', stopTourNow);
        input.addEventListener('pointerdown', stopTourNow);
        input.addEventListener('change', () => {
          store.set({ [key]: input.checked }, 'input');
        });
      }
    }

    for (const presetBtn of inst.root.querySelectorAll<HTMLButtonElement>('[data-preset-id]')) {
      presetBtn.addEventListener('click', () => {
        const pid = presetBtn.dataset.presetId;
        if (pid) {
          const prev = store.get();
          store.applyPreset(pid);
          const next = store.get();
          const changed = Object.keys(next).filter((k) => next[k] !== prev[k]);
          if (changed.length > 0) persistChainOverride(inst.labId, next, changed);
        }
      });
    }

    const resetBtn = inst.root.querySelector<HTMLButtonElement>('[data-lab-reset]');
    resetBtn?.addEventListener('pointerdown', stopTourNow);
    resetBtn?.addEventListener('focus', stopTourNow);
    resetBtn?.addEventListener('click', () => store.reset());
    inst.root.dataset.controlsBound = 'true';
  };

  const applyDeepLinkPresetIfPending = (inst: LabInstance) => {
    const presetId = pendingDeepLinkPresets.get(inst.labId);
    if (!presetId || !inst.manifest || !inst.store) return;
    pendingDeepLinkPresets.delete(inst.labId);
    const valid = inst.manifest.presets.some((p) => p?.id === presetId);
    if (!valid) {
      logEvent({ level: 'warn', code: 'PRESET_NOT_FOUND', labId: inst.labId, context: { presetId, source: 'hash' } });
      return;
    }
    inst.store.applyPreset(presetId);
    syncDomFromStore(inst);
    scheduler.requestFrame(inst.labId);
  };

  const loadLab = async (inst: LabInstance): Promise<void> => {
    if (inst.loadPromise) return inst.loadPromise;
    if (inst.state !== 'dormant' && inst.state !== 'evicted') return;
    const loader = LAB_LOADERS[inst.labId];
    if (!loader) return;

    const run = async () => {
      transition(inst, 'loading', 'PRELOAD_WINDOW');
      let mod: LabModule | null = null;
      while (!mod) {
        if (disposed) return;
        try {
          mod = await loader();
          // Pre-cache @ptp/physics mergeReferenceShotOverrides (already pulled in by lab chunk)
          if (!cachedMergeOverrides) {
            const phys = await import('@ptp/physics');
            if (typeof phys.mergeReferenceShotOverrides === 'function') {
              cachedMergeOverrides = phys.mergeReferenceShotOverrides as MergeOverridesFn;
            }
          }
        } catch (err) {
          if (inst.retries < 1) {
            inst.retries += 1;
            logEvent({ level: 'warn', code: 'CHUNK_LOAD_RETRY', labId: inst.labId, context: { phase: 'module', attempt: inst.retries, err: String(err) } });
            // Wait for retry inside this Promise so `initialReady` / `ptp:interactive` never fires before controls bind or terminal fallback
            await new Promise<void>((resolve) => setTimeout(resolve, CHUNK_RETRY_DELAY_MS));
            continue;
          }
          logEvent({ level: 'warn', code: 'CHUNK_LOAD', labId: inst.labId, context: { phase: 'module', err: String(err) } });
          enterFallback(inst, 'CHUNK_LOAD');
          return;
        }
      }
      if (disposed) return;

      inst.manifest = mod.manifest;
      if (!inst.store) {
        inst.store = createLabStore(mod.manifest, undefined, {
          reducedMotion,
          canRunTour: () => inst.state === 'active',
        });
        const saved = handoff[inst.labId];
        if (saved) inst.store.restore(saved);
        inst.store.subscribe(() => syncDomFromStore(inst));
        bindControls(inst);
        syncDomFromStore(inst);
      }

      const needsGl = mod.manifest.engines.includes('gl');
      const canvas = inst.root.querySelector<HTMLCanvasElement>('[data-lab-canvas]');
      let surface: RenderSurface | null = null;
      if (needsGl && canvas) {
        if (canvas.dataset.isoGl === 'true') {
          if (tier === 'static' || hub.state === 'failed') {
            enterFallback(inst, 'NO_WEBGL2');
            return;
          }
        } else {
          surface = hub.acquireSurface({
            labId: inst.labId,
            canvas,
            blend: 'normal',
          });
          if (!surface) {
            enterFallback(inst, 'NO_WEBGL2');
            return;
          }
        }
        // P2-9 & P2-13: Wrap ensureShaderKernels() inside unified recoverable CHUNK_LOAD retry loop (blocks initialReady until settled)
        let kernelsLoaded = false;
        while (!kernelsLoaded) {
          if (disposed) {
            hub.release(inst.labId);
            return;
          }
          try {
            await ensureShaderKernels();
            kernelsLoaded = true;
          } catch (err) {
            if (inst.retries < 1) {
              inst.retries += 1;
              logEvent({ level: 'warn', code: 'CHUNK_LOAD_RETRY', labId: inst.labId, context: { phase: 'shader-kernels', attempt: inst.retries, err: String(err) } });
              await new Promise<void>((resolve) => setTimeout(resolve, CHUNK_RETRY_DELAY_MS));
              continue;
            }
            hub.release(inst.labId);
            surface = null;
            logEvent({ level: 'warn', code: 'CHUNK_LOAD', labId: inst.labId, context: { phase: 'shader-kernels', err: String(err) } });
            enterFallback(inst, 'CHUNK_LOAD');
            return;
          }
        }
      }
      inst.surface = surface;

      // Mount-scoped PixelClient isolates generations and cleans up assets/listeners on eviction
      inst.releaseScopedPixel?.();
      inst.releaseScopedPixel = null;
      const scopedPixel = mod.manifest.engines.includes('px')
        ? pixelClient.createScopedClient(inst.labId)
        : null;
      if (scopedPixel) {
        inst.releaseScopedPixel = scopedPixel.release;
      }

      const view = mod.createView();
      inst.view = view;
      const ctx: LabContext<Record<string, ParamValue>, Record<string, unknown>, I18nKey> = {
        labId: inst.labId,
        root: inst.root,
        store: inst.store,
        surface,
        pixel: scopedPixel ? scopedPixel.client : null,
        get theme() { return currentTheme; },
        locale,
        t,
        tier,
        get reducedMotion() { return reducedMotion; },
        requestFrame: () => scheduler.requestFrame(inst.labId),
        log: logEvent,
      };

      hub.setContextLab(inst.labId);
      try {
        await Promise.race([
          Promise.resolve(view.mount(ctx)),
          new Promise<never>((_, reject) => setTimeout(() => reject(new Error('mount timeout')), MOUNT_TIMEOUT_MS)),
        ]);
      } catch (err) {
        hub.setContextLab(null);
        scopedPixel?.release();
        inst.releaseScopedPixel = null;
        hub.release(inst.labId);
        inst.view = null;
        inst.surface = null;
        logEvent({ level: 'error', code: 'LAB_EXCEPTION', labId: inst.labId, context: { phase: 'mount', err: String(err) } });
        enterFallback(inst, 'LAB_EXCEPTION');
        return;
      } finally {
        hub.setContextLab(null);
      }

      clearFallbackUi(inst);
      transition(inst, 'ready', 'MOUNT_OK');

      scheduler.register({
        labId: inst.labId,
        root: inst.root,
        needsFrame: () => {
          try {
            return inst.view ? inst.view.needsFrame() : false;
          } catch {
            return false;
          }
        },
        render: (frame) => {
          if (!inst.view || inst.state !== 'active') return false;
          const hasSurface = Boolean(inst.surface);
          const presentBefore = hasSurface ? hub.getPresentCount(inst.labId) : 0;
          hub.setContextLab(inst.labId);
          try {
            inst.view.render(frame);
          } catch (err) {
            logEvent({ level: 'error', code: 'LAB_EXCEPTION', labId: inst.labId, context: { phase: 'render', err: String(err) } });
            enterFallback(inst, 'LAB_EXCEPTION');
            return false;
          } finally {
            hub.setContextLab(null);
          }
          if (inst.state !== 'active') return false;
          return hasSurface ? hub.getPresentCount(inst.labId) > presentBefore : true;
        },
        isActive: () => inst.state === 'active',
        onScaleChange: (scale) => {
          if (inst.surface) inst.surface.scale = scale;
        },
        getRenderDimensions: () => {
          if (inst.surface) return { width: inst.surface.width, height: inst.surface.height };
          const c = inst.root.querySelector<HTMLCanvasElement>('[data-lab-canvas], canvas');
          return c ? { width: c.width, height: c.height } : null;
        },
        flushGpuForStress: () => {
          inst.surface?.gl.finish();
        },
      });

      applyDeepLinkPresetIfPending(inst);

      if (inst.inViewport) {
        transition(inst, 'active', 'IN_VIEWPORT');
        // Render first frame synchronously so initialReady guarantees painted pixels too
        hub.setContextLab(inst.labId);
        try {
          view.render({ now: performance.now(), dt: 0, scale: inst.surface?.scale ?? (tier === 'lite' ? 0.75 : 1.0) });
        } catch {
          // Isolated
        } finally {
          hub.setContextLab(null);
        }
      } else {
        // Paint 1 initial frame once mounted so preloaded offscreen labs are never blank, then suspend (0 idle frames)
        hub.setContextLab(inst.labId);
        try {
          view.render({ now: performance.now(), dt: 0, scale: tier === 'lite' ? 0.75 : 1.0 });
        } catch {
          // Isolated
        } finally {
          hub.setContextLab(null);
        }
        transition(inst, 'suspended', 'MOUNTED_OFFSCREEN');
      }
    };

    const p = run().finally(() => {
      if (inst.loadPromise === p) inst.loadPromise = null;
    });
    inst.loadPromise = p;
    return p;
  };

  // Preload observer (1-screen lookahead) is activated ONLY after first scroll so PERF-03 initial load
  // never fetches offscreen lab chunks below the fold.
  let preloadEnabled = false;
  const preloadObserver = typeof IntersectionObserver !== 'undefined'
    ? new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          const id = (entry.target as HTMLElement).dataset.labId as LabId | undefined;
          if (!id) continue;
          const inst = instances.get(id);
          if (!inst) continue;
          if (entry.isIntersecting && (inst.state === 'dormant' || inst.state === 'evicted')) {
            void loadLab(inst);
          }
        }
      },
      { rootMargin: '100% 0px' },
    )
    : null;

  const enablePreloadObserver = () => {
    if (preloadEnabled || !preloadObserver) return;
    preloadEnabled = true;
    for (const inst of instances.values()) {
      preloadObserver.observe(inst.root);
    }
  };
  if (typeof window !== 'undefined') {
    window.addEventListener('scroll', enablePreloadObserver, { once: true, passive: true });
  }

  const activeObserver = typeof IntersectionObserver !== 'undefined'
    ? new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          const id = (entry.target as HTMLElement).dataset.labId as LabId | undefined;
          if (!id) continue;
          const inst = instances.get(id);
          if (!inst) continue;
          inst.inViewport = entry.isIntersecting;
          if (entry.isIntersecting) {
            if (inst.state === 'ready' || inst.state === 'suspended') {
              transition(inst, 'active', 'ENTER_VIEWPORT');
            } else if (inst.state === 'dormant' || inst.state === 'evicted') {
              void loadLab(inst);
            }
          } else if (inst.state === 'active') {
            transition(inst, 'suspended', 'LEAVE_VIEWPORT');
          }
        }
      },
      { threshold: 0.01 },
    )
    : null;

  const evictObserver = typeof IntersectionObserver !== 'undefined'
    ? new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.isIntersecting) continue;
          const id = (entry.target as HTMLElement).dataset.labId as LabId | undefined;
          if (!id) continue;
          const inst = instances.get(id);
          if (!inst || inst.state !== 'suspended') continue;
          transition(inst, 'evicted', 'FAR_OFFSCREEN');
        }
      },
      { rootMargin: '300% 0px' },
    )
    : null;

  const aboveTheFoldLoads: Promise<void>[] = [];
  const vh = typeof window !== 'undefined' ? window.innerHeight : 900;

  for (const el of document.querySelectorAll<HTMLElement>('[data-lab-id]')) {
    const labId = el.dataset.labId as LabId | undefined;
    if (!labId) continue;
    const rect = el.getBoundingClientRect();
    const visibleInitially = rect.top < vh && rect.bottom > 0;
    const inst: LabInstance = {
      labId,
      root: el,
      state: 'dormant',
      manifest: null,
      store: null,
      view: null,
      surface: null,
      releaseScopedPixel: null,
      inViewport: visibleInitially,
      retries: 0,
      lastSuspendedAt: 0,
      loadPromise: null,
    };
    instances.set(labId, inst);
    activeObserver?.observe(el);
    evictObserver?.observe(el);
    if (visibleInitially) {
      aboveTheFoldLoads.push(loadLab(inst));
    }
  }

  // Handle `#lab-…?preset=…` deep links on initial page load & hashchange
  const handleDeepLink = (rawHash: string, isInitialLoad: boolean) => {
    const parsed = parseDeepLinkHash(rawHash);
    if (!parsed) return;
    const targetEl = document.getElementById(parsed.anchorId)
      ?? document.querySelector<HTMLElement>(`[data-lab-id="${parsed.anchorId}"]`);
    if (!targetEl) return;

    // If hash carried `?preset=...`, browser's native anchor scroll fails because id doesn't include `?preset=...`.
    if (rawHash.includes('?')) {
      targetEl.scrollIntoView({ block: 'start', behavior: 'instant' as ScrollBehavior });
    }

    const labRoot = targetEl.matches('[data-lab-id]')
      ? targetEl
      : targetEl.closest<HTMLElement>('[data-lab-id]');
    const labId = labRoot?.dataset.labId as LabId | undefined;
    if (!labId) return;
    const inst = instances.get(labId);
    if (!inst) return;

    if (parsed.presetId) {
      // REQ-05: On initial page load after a locale switch, valid sessionStorage handoff parameters
      // take precedence over the URL's `?preset=` so user adjustments are never clobbered.
      if (isInitialLoad && hasValidHandoffFor(labId)) {
        if (!inst.manifest || !inst.store) {
          inst.inViewport = true;
          aboveTheFoldLoads.push(loadLab(inst));
        }
        return;
      }
      pendingDeepLinkPresets.set(labId, parsed.presetId);
      if (inst.manifest && inst.store) {
        applyDeepLinkPresetIfPending(inst);
      } else {
        inst.inViewport = true;
        aboveTheFoldLoads.push(loadLab(inst));
      }
    }
  };

  if (typeof window !== 'undefined') {
    if (window.location.hash) {
      handleDeepLink(window.location.hash, true);
    }
    window.addEventListener('hashchange', () => {
      handleDeepLink(window.location.hash, false);
    });
  }

  reducedQuery?.addEventListener('change', (ev) => {
    reducedMotion = ev.matches;
    for (const inst of instances.values()) {
      inst.store?.setReducedMotion(reducedMotion);
      try { inst.view?.setReducedMotion(reducedMotion); } catch { /* isolated */ }
    }
  });

  const initialReady = Promise.allSettled(aboveTheFoldLoads).then(() => undefined);

  return {
    tier,
    initialReady,
    setTheme(theme: ThemeMode) {
      currentTheme = theme;
      hub.setTheme(getThemeBlock(theme));
      for (const inst of instances.values()) {
        if (!inst.view) continue;
        hub.setContextLab(inst.labId);
        try {
          inst.view.onTheme(theme);
        } catch {
          // isolated
        } finally {
          hub.setContextLab(null);
        }
      }
      scheduler.renderNowAll();
    },
    captureHandoffSnapshot(targetRoute?: string): StoredHandoffPayload {
      const labs: LabStateHandoff['labs'] = {};
      for (const inst of instances.values()) {
        if (inst.store && (inst.state === 'active' || inst.state === 'suspended' || inst.state === 'fallback')) {
          labs[inst.labId] = inst.store.snapshot();
        }
      }
      return {
        v: 1,
        ts: Date.now(),
        route: normalizeMirrorRoute(targetRoute ?? (typeof window !== 'undefined' ? window.location.pathname : '/')),
        labs,
      };
    },
    disposeAll() {
      disposed = true;
      unsubWorkerFailed();
      unsubWorkerDone();
      preloadObserver?.disconnect();
      activeObserver?.disconnect();
      evictObserver?.disconnect();
      for (const inst of instances.values()) {
        scheduler.unregister(inst.labId);
        try { inst.view?.dispose(); } catch { /* isolated */ }
        inst.releaseScopedPixel?.();
        inst.releaseScopedPixel = null;
        inst.store?.dispose();
        hub.release(inst.labId);
      }
      instances.clear();
    },
  };
}
