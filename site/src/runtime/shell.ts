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

async function applyReferenceShotOverrides(forceReset = false): Promise<void> {
  const cards = document.querySelectorAll<HTMLElement>('[data-reference-shot]');
  if (cards.length === 0) return;
  try {
    const raw = localStorage.getItem(CHAIN_KEY);
    if (!raw && !forceReset) return;
    const { REFERENCE_SHOT, sanitizeReferenceShot } = await import('@ptp/physics');
    const overrides = raw ? sanitizeReferenceShot(JSON.parse(raw)) : {};
    const merged = { ...REFERENCE_SHOT, ...overrides };
    const hasOverrides = Object.keys(overrides).length > 0;

    const setField = (field: string, value: string) => {
      for (const el of document.querySelectorAll<HTMLElement>(`[data-ref-field="${field}"]`)) {
        el.textContent = value;
      }
    };
    setField('fNumber', `f/${Number(merged.fNumber.toFixed(2))}`);
    setField('iso', `ISO ${Math.round(merged.iso)}`);
    setField(
      'wbK',
      overrides.wbK !== undefined
        ? `${Math.round(merged.wbK)} K`
        : `${REFERENCE_SHOT.wbK} K (${REFERENCE_SHOT.whitePoint})`,
    );
    const shutterText = merged.shutter_s < 0.5
      ? `1/${Math.max(1, Math.round(1 / merged.shutter_s))} s`
      : `${Number(merged.shutter_s.toFixed(2))} s`;
    setField('shutter_s', shutterText);

    for (const badge of document.querySelectorAll<HTMLElement>('[data-ref-synced]')) {
      badge.hidden = !hasOverrides;
    }
    for (const btn of document.querySelectorAll<HTMLButtonElement>('[data-ref-reset]')) {
      btn.hidden = !hasOverrides;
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

  // Apply persisted reference shot overrides safely & react to live updates/resets
  void applyReferenceShotOverrides();
  window.addEventListener('ptp:chainchange', () => {
    void applyReferenceShotOverrides();
  });
  for (const resetBtn of document.querySelectorAll<HTMLButtonElement>('[data-ref-reset]')) {
    resetBtn.addEventListener('click', () => {
      try {
        localStorage.removeItem(CHAIN_KEY);
      } catch {
        // Ignore storage error
      }
      void applyReferenceShotOverrides(true);
    });
  }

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
