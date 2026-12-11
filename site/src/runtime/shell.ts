import type { Locale, ThemeMode } from '@ptp/lab-contract';
import { getGpuHub } from './gpu-hub';
import { initLabRuntime, type LabRuntimeController } from './lab-runtime';
import { installDebugApi, logEvent, markPtpReady } from './log';

const THEME_KEY = 'ptp:theme';
const CHAIN_KEY = 'ptp:chain:v1';
const HANDOFF_KEY = 'ptp:labstate:v1';
const MAX_HANDOFF_BYTES = 32 * 1024;

let initialized = false;
let runtimeController: LabRuntimeController | null = null;

function currentTheme(): ThemeMode {
  return document.documentElement.dataset.theme === 'light' ? 'light' : 'dark';
}

function updateThemeButton(btn: HTMLButtonElement | null, theme: ThemeMode): void {
  if (!btn) return;
  const label = btn.querySelector<HTMLElement>('[data-theme-label]');
  if (label) {
    label.textContent = theme === 'light'
      ? (btn.dataset.labelLight ?? 'Light')
      : (btn.dataset.labelDark ?? 'Dark');
  }
  btn.setAttribute(
    'aria-label',
    theme === 'light'
      ? (btn.dataset.ariaToDark ?? 'Switch to Dark')
      : (btn.dataset.ariaToLight ?? 'Switch to Light'),
  );
}

function findNearestAnchorId(): string {
  const candidates = document.querySelectorAll<HTMLElement>('section[id], h2[id], .ptp-lab[id], figure[id]');
  let bestId = '';
  let bestDist = Infinity;
  for (const el of candidates) {
    const top = el.getBoundingClientRect().top;
    const dist = Math.abs(top - 80);
    if (dist < bestDist) {
      bestDist = dist;
      bestId = el.id;
    }
  }
  return bestId;
}

async function applyReferenceShotOverrides(): Promise<void> {
  try {
    const raw = localStorage.getItem(CHAIN_KEY);
    if (!raw) return;
    const { REFERENCE_SHOT, sanitizeReferenceShot } = await import('@ptp/physics');
    const parsed: unknown = JSON.parse(raw);
    const overrides = sanitizeReferenceShot(parsed);
    const merged = { ...REFERENCE_SHOT, ...overrides };

    const setField = (field: string, value: string) => {
      for (const el of document.querySelectorAll<HTMLElement>(`[data-ref-field="${field}"]`)) {
        el.textContent = value;
      }
    };
    if (overrides.fNumber !== undefined) setField('fNumber', `f/${merged.fNumber}`);
    if (overrides.iso !== undefined) setField('iso', `ISO ${merged.iso}`);
    if (overrides.wbK !== undefined) setField('wbK', `${merged.wbK} K`);
    if (overrides.shutter_s !== undefined) {
      const denom = merged.shutter_s < 1 ? `1/${Math.round(1 / merged.shutter_s)} s` : `${merged.shutter_s} s`;
      setField('shutter_s', denom);
    }
  } catch {
    logEvent({ level: 'warn', code: 'CHAIN_OVERRIDE_INVALID' });
  }
}

function syncPosterThemes(theme: ThemeMode): void {
  for (const img of document.querySelectorAll<HTMLImageElement>('.ptp-lab-poster')) {
    const nextSrc = theme === 'light' ? img.dataset.posterLight : img.dataset.posterDark;
    if (nextSrc && img.getAttribute('src') !== nextSrc) {
      img.setAttribute('src', nextSrc);
    }
  }
}

export function initShell(): void {
  if (initialized || typeof window === 'undefined') return;
  initialized = true;

  const locale: Locale = document.body.dataset.locale === 'en' ? 'en' : 'zh';
  const theme = currentTheme();
  const themeBtn = document.querySelector<HTMLButtonElement>('[data-theme-toggle]');
  updateThemeButton(themeBtn, theme);

  // Sync light/dark class on anatomy root and theme-matched fallback posters
  document.body.dataset.theme = theme;
  syncPosterThemes(theme);

  // Apply persisted reference shot overrides safely
  void applyReferenceShotOverrides();

  // Initialize lab runtime and debug hook
  runtimeController = initLabRuntime(locale, theme);
  installDebugApi(() => getGpuHub().stats());

  // Atomic same-frame theme toggle (AGENTS.md §5.3 & spec §5.3)
  themeBtn?.addEventListener('click', () => {
    const next: ThemeMode = currentTheme() === 'light' ? 'dark' : 'light';
    requestAnimationFrame(() => {
      document.documentElement.setAttribute('data-theme-switching', '');
      document.documentElement.dataset.theme = next;
      document.body.dataset.theme = next;
      updateThemeButton(themeBtn, next);
      syncPosterThemes(next);

      runtimeController?.setTheme(next);
      window.dispatchEvent(new CustomEvent('ptp:themechange', { detail: { theme: next } }));

      requestAnimationFrame(() => {
        document.documentElement.removeAttribute('data-theme-switching');
      });

      try {
        localStorage.setItem(THEME_KEY, next);
      } catch {
        logEvent({ level: 'warn', code: 'THEME_PERSIST_FAILED' });
      }
    });
  });

  // Bilingual mirror switch with sessionStorage lab state handoff
  const langLink = document.querySelector<HTMLAnchorElement>('[data-locale-switch]');
  langLink?.addEventListener('click', (event) => {
    if (!runtimeController) return;
    const snap = runtimeController.captureHandoffSnapshot();
    const json = JSON.stringify(snap);
    if (json.length <= MAX_HANDOFF_BYTES) {
      try {
        sessionStorage.setItem(HANDOFF_KEY, json);
      } catch {
        // Ignore private browsing storage error
      }
    }
    const anchor = findNearestAnchorId();
    if (anchor) {
      event.preventDefault();
      const targetUrl = new URL(langLink.href, window.location.origin);
      targetUrl.hash = anchor;
      window.location.assign(targetUrl.toString());
    }
  });

  // Mark shell interactive for PERF-03 measurement
  if (typeof performance !== 'undefined' && typeof performance.mark === 'function') {
    performance.mark('ptp:interactive');
  }
  markPtpReady();
}
