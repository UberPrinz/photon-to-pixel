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
import { getTranslator, type I18nKey } from '../i18n/index';
import { createLabStore, formatReadoutValue, type ManagedLabStore } from './lab-store';
import { getGpuHub } from './gpu-hub';
import { getPixelClient } from './pixel-client';
import { FrameScheduler } from './scheduler';
import { getThemeBlock } from './theme-block';
import { logEvent } from './log';

const CAPS_KEY = 'ptp:caps:v1';
const HANDOFF_KEY = 'ptp:labstate:v1';
const HANDOFF_TTL_MS = 10 * 60 * 1000;
const MOUNT_TIMEOUT_MS = 5000;

interface LabInstance {
  labId: LabId;
  root: HTMLElement;
  state: LabState;
  manifest: AnyLabManifest | null;
  store: ManagedLabStore<Record<string, ParamValue>, Record<string, unknown>> | null;
  view: LabView<Record<string, ParamValue>, Record<string, unknown>, I18nKey> | null;
  surface: RenderSurface | null;
  inViewport: boolean;
  retries: number;
  lastSuspendedAt: number;
}

export interface LabRuntimeController {
  readonly tier: CapabilityTier;
  setTheme(theme: ThemeMode): void;
  captureHandoffSnapshot(): LabStateHandoff;
  disposeAll(): void;
}

function detectCapabilityTier(): CapabilityTier {
  if (typeof window === 'undefined') return 'static';
  try {
    const cached = sessionStorage.getItem(CAPS_KEY);
    if (cached) {
      const parsed = JSON.parse(cached) as { tier?: CapabilityTier };
      if (parsed.tier === 'full' || parsed.tier === 'lite' || parsed.tier === 'static') {
        return parsed.tier;
      }
    }
  } catch {
    // Ignore storage read failure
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

  try {
    sessionStorage.setItem(CAPS_KEY, JSON.stringify({ tier }));
  } catch {
    // Ignore private browsing
  }
  return tier;
}

function readAndConsumeHandoff(): Partial<Record<LabId, { params: Record<string, unknown> }>> {
  if (typeof sessionStorage === 'undefined') return {};
  try {
    const raw = sessionStorage.getItem(HANDOFF_KEY);
    if (!raw) return {};
    sessionStorage.removeItem(HANDOFF_KEY);
    const parsed = JSON.parse(raw) as LabStateHandoff;
    if (parsed.v !== 1 || typeof parsed.ts !== 'number' || Date.now() - parsed.ts > HANDOFF_TTL_MS) {
      return {};
    }
    return parsed.labs ?? {};
  } catch {
    return {};
  }
}

export function initLabRuntime(locale: Locale, initialTheme: ThemeMode): LabRuntimeController {
  const tier = detectCapabilityTier();
  const t = getTranslator(locale);
  const handoff = readAndConsumeHandoff();
  let currentTheme: ThemeMode = initialTheme;

  const reducedQuery = typeof window !== 'undefined' && typeof window.matchMedia === 'function'
    ? window.matchMedia('(prefers-reduced-motion: reduce)')
    : null;
  let reducedMotion = reducedQuery?.matches ?? false;

  const instances = new Map<LabId, LabInstance>();
  const scheduler = new FrameScheduler(tier);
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
    onContextLost: (labIds, repeated) => {
      for (const id of labIds) {
        const inst = instances.get(id);
        if (!inst) continue;
        try {
          inst.view?.onGpuLost();
        } catch (err) {
          logEvent({ level: 'error', code: 'LAB_EXCEPTION', labId: id, context: { phase: 'onGpuLost', err: String(err) } });
        }
        enterFallback(inst, repeated ? 'CONTEXT_LOST_REPEAT' : 'CONTEXT_LOST');
      }
    },
    onContextRestored: (labIds) => {
      for (const id of labIds) {
        const inst = instances.get(id);
        if (!inst || !inst.view) continue;
        inst.view.onGpuRestored()
          .then(() => {
            transition(inst, inst.inViewport ? 'active' : 'suspended', 'CONTEXT_RESTORED');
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
      hub.release(inst.labId);
    }

    logEvent({
      level: to === 'fallback' ? 'warn' : 'info',
      code: 'LAB_STATE',
      labId: inst.labId,
      context: { from, to, reason, tier },
    });
  };

  const enterFallback = (inst: LabInstance, reason: FallbackReason) => {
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

  const syncDomFromStore = (inst: LabInstance) => {
    if (!inst.manifest || !inst.store) return;
    const params = inst.store.get();
    const readouts = inst.store.readouts();

    // Update readouts
    for (const spec of inst.manifest.readouts) {
      const el = inst.root.querySelector<HTMLElement>(`[data-readout-id="${spec.id}"]`);
      if (el) {
        el.textContent = formatReadoutValue(readouts[spec.id], spec.format, inst.labId, spec.id);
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
          const suffix = spec.unit === 'none' ? '' : ` ${spec.unit}`;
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

    for (const [key, spec] of Object.entries(inst.manifest.params) as [string, ParamSpec][]) {
      if (spec.type === 'number') {
        const input = inst.root.querySelector<HTMLInputElement>(`input[data-param="${key}"]`);
        if (!input) continue;
        input.addEventListener('pointerdown', () => scheduler.setInteracting(inst.labId, true));
        input.addEventListener('pointerup', () => scheduler.setInteracting(inst.labId, false));
        input.addEventListener('pointercancel', () => scheduler.setInteracting(inst.labId, false));
        input.addEventListener('input', () => {
          store.set({ [key]: Number(input.value) }, 'input');
        });
      } else if (spec.type === 'enum') {
        const btns = inst.root.querySelectorAll<HTMLButtonElement>(`button[data-param="${key}"]`);
        for (const btn of btns) {
          btn.addEventListener('click', () => {
            if (btn.dataset.option) {
              store.set({ [key]: btn.dataset.option }, 'input');
            }
          });
        }
      } else if (spec.type === 'bool') {
        const input = inst.root.querySelector<HTMLInputElement>(`input[data-param="${key}"]`);
        if (!input) continue;
        input.addEventListener('change', () => {
          store.set({ [key]: input.checked }, 'input');
        });
      }
    }

    for (const presetBtn of inst.root.querySelectorAll<HTMLButtonElement>('[data-preset-id]')) {
      presetBtn.addEventListener('click', () => {
        const pid = presetBtn.dataset.presetId;
        if (pid) store.applyPreset(pid);
      });
    }

    const resetBtn = inst.root.querySelector<HTMLButtonElement>('[data-lab-reset]');
    resetBtn?.addEventListener('click', () => store.reset());
  };

  const loadLab = async (inst: LabInstance) => {
    if (inst.state !== 'dormant' && inst.state !== 'evicted') return;
    const loader = LAB_LOADERS[inst.labId];
    if (!loader) return;

    transition(inst, 'loading', 'PRELOAD_WINDOW');
    let mod: LabModule;
    try {
      mod = await loader();
    } catch (err) {
      if (inst.retries < 1) {
        inst.retries += 1;
        inst.state = 'dormant';
        setTimeout(() => { void loadLab(inst); }, 2000);
        return;
      }
      logEvent({ level: 'warn', code: 'CHUNK_LOAD', labId: inst.labId, context: { err: String(err) } });
      enterFallback(inst, 'CHUNK_LOAD');
      return;
    }

    inst.manifest = mod.manifest;
    if (!inst.store) {
      inst.store = createLabStore(mod.manifest, undefined, { reducedMotion });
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
    inst.surface = surface;

    const view = mod.createView();
    inst.view = view;
    const ctx: LabContext<Record<string, ParamValue>, Record<string, unknown>, I18nKey> = {
      labId: inst.labId,
      root: inst.root,
      store: inst.store,
      surface,
      pixel: mod.manifest.engines.includes('px') ? getPixelClient() : null,
      theme: currentTheme,
      locale,
      t,
      tier,
      reducedMotion,
      requestFrame: () => scheduler.requestFrame(inst.labId),
      log: logEvent,
    };

    try {
      await Promise.race([
        Promise.resolve(view.mount(ctx)),
        new Promise<never>((_, reject) => setTimeout(() => reject(new Error('mount timeout')), MOUNT_TIMEOUT_MS)),
      ]);
    } catch (err) {
      logEvent({ level: 'error', code: 'LAB_EXCEPTION', labId: inst.labId, context: { phase: 'mount', err: String(err) } });
      enterFallback(inst, 'LAB_EXCEPTION');
      return;
    }

    const badge = inst.root.querySelector<HTMLElement>('[data-lab-badge]');
    if (badge) badge.textContent = t('lab.statusLive');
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
        try {
          inst.view?.render(frame);
        } catch (err) {
          logEvent({ level: 'error', code: 'LAB_EXCEPTION', labId: inst.labId, context: { phase: 'render', err: String(err) } });
          enterFallback(inst, 'LAB_EXCEPTION');
        }
      },
      isActive: () => inst.state === 'active',
      onScaleChange: (scale) => {
        if (inst.surface) inst.surface.scale = scale;
      },
    });

    if (inst.inViewport) {
      transition(inst, 'active', 'IN_VIEWPORT');
    } else {
      // Paint 1 initial frame once mounted so preloaded offscreen labs are never blank, then suspend (0 idle frames)
      try {
        view.render({ now: performance.now(), dt: 0, scale: tier === 'lite' ? 0.75 : 1.0 });
      } catch {
        // Isolated
      }
      transition(inst, 'suspended', 'MOUNTED_OFFSCREEN');
    }
  };

  // Discover all lab cards on this page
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

  for (const el of document.querySelectorAll<HTMLElement>('[data-lab-id]')) {
    const labId = el.dataset.labId as LabId | undefined;
    if (!labId) continue;
    const inst: LabInstance = {
      labId,
      root: el,
      state: 'dormant',
      manifest: null,
      store: null,
      view: null,
      surface: null,
      inViewport: false,
      retries: 0,
      lastSuspendedAt: 0,
    };
    instances.set(labId, inst);
    preloadObserver?.observe(el);
    activeObserver?.observe(el);
  }

  reducedQuery?.addEventListener('change', (ev) => {
    reducedMotion = ev.matches;
    for (const inst of instances.values()) {
      inst.store?.setReducedMotion(reducedMotion);
      try { inst.view?.setReducedMotion(reducedMotion); } catch { /* isolated */ }
    }
  });

  return {
    tier,
    setTheme(theme: ThemeMode) {
      currentTheme = theme;
      hub.setTheme(getThemeBlock(theme));
      for (const inst of instances.values()) {
        try { inst.view?.onTheme(theme); } catch { /* isolated */ }
      }
      scheduler.renderNowAll();
    },
    captureHandoffSnapshot(): LabStateHandoff {
      const labs: LabStateHandoff['labs'] = {};
      for (const inst of instances.values()) {
        if (inst.store && (inst.state === 'active' || inst.state === 'suspended' || inst.state === 'fallback')) {
          labs[inst.labId] = inst.store.snapshot();
        }
      }
      return { v: 1, ts: Date.now(), labs };
    },
    disposeAll() {
      preloadObserver?.disconnect();
      activeObserver?.disconnect();
      for (const inst of instances.values()) {
        scheduler.unregister(inst.labId);
        try { inst.view?.dispose(); } catch { /* isolated */ }
        inst.store?.dispose();
        hub.release(inst.labId);
      }
      instances.clear();
    },
  };
}
