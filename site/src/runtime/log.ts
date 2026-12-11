import type { GpuStats, LogEvent, LogFn, PtpDebugApi } from '@ptp/lab-contract';

const RING_CAPACITY = 200;
const ring: LogEvent[] = [];
const listeners = new Set<() => void>();

let readyResolver: (() => void) | null = null;
const readyPromise = new Promise<void>((resolve) => {
  readyResolver = resolve;
});

export function markPtpReady(): void {
  if (readyResolver) {
    readyResolver();
    readyResolver = null;
  }
}

export const logEvent: LogFn = (event) => {
  const entry: LogEvent = {
    ...event,
    ts: Date.now(),
  };
  if (ring.length >= RING_CAPACITY) {
    ring.shift();
  }
  ring.push(entry);

  // AGENTS.md / spec §4.7: only genuine defects call console.error
  if (entry.level === 'error') {
    console.error(`[ptp:${entry.code}]`, entry.labId ?? '', entry.context ?? {});
  } else if (entry.level === 'warn') {
    console.warn(`[ptp:${entry.code}]`, entry.labId ?? '', entry.context ?? {});
  }

  for (const fn of listeners) fn();
};

export function getLogErrors(): LogEvent[] {
  return ring.filter((e) => e.level === 'error');
}

export function dumpLogs(): LogEvent[] {
  return ring.slice();
}

export function clearLogs(): void {
  ring.length = 0;
}

declare global {
  interface Window {
    __ptp?: PtpDebugApi;
  }
}

export function installDebugApi(getStats: () => GpuStats): PtpDebugApi {
  const api: PtpDebugApi = {
    ready: readyPromise,
    stats: () => getStats(),
    errors: () => getLogErrors(),
    dump: () => dumpLogs(),
  };

  if (typeof window !== 'undefined') {
    window.__ptp = api;
    maybeMountDebugHud(api);
  }
  return api;
}

function maybeMountDebugHud(api: PtpDebugApi): void {
  if (typeof window === 'undefined' || typeof document === 'undefined') return;
  const params = new URLSearchParams(window.location.search);
  if (params.get('debug') !== '1') return;
  if (document.querySelector('[data-ptp-debug-hud]')) return;

  const hud = document.createElement('aside');
  hud.className = 'ptp-debug-hud';
  hud.setAttribute('data-ptp-debug-hud', '');
  hud.setAttribute('aria-label', 'PTP Debug Diagnostics');
  document.body.appendChild(hud);

  const renderHud = () => {
    const s = api.stats();
    const errs = api.errors();
    const kb = (s.bytes / 1024).toFixed(1);
    hud.textContent = [
      `PTP DEBUG · ${s.strategy} (${s.state})`,
      `ctx=${s.contexts} surfaces=${s.surfaces} gpu=${kb} KB lost=${s.lostCount}`,
      `renderer=${s.renderer}`,
      `logs=${dumpLogs().length} errors=${errs.length}`,
    ].join('\n');
    hud.style.whiteSpace = 'pre-line';
  };

  listeners.add(renderHud);
  renderHud();
  window.setInterval(renderHud, 1000);
}
