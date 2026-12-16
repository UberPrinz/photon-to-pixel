import type { Locale, ThemeMode } from '@ptp/lab-contract';
import { getGpuHub } from './gpu-hub';
import { initLabRuntime, parseDeepLinkHash, type LabRuntimeController } from './lab-runtime';
import { installDebugApi, logEvent, markPtpReady } from './log';
import {
  normalizeMirrorRoute,
  safeLocalGet,
  safeLocalRemove,
  safeLocalSet,
  safeSessionSet,
} from './storage';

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
  const candidates = document.querySelectorAll<HTMLElement>(
    'section[id], h2[id], .ptp-lab[id], figure[id], details[id], [id^="ref-"]',
  );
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

function resolveMirrorHash(): string {
  // P2-15: Prefer valid explicit current URL hash (including #ref-*, #deep-*, #lab-...?preset=...)
  const rawHash = window.location.hash;
  const parsed = parseDeepLinkHash(rawHash);
  if (parsed) {
    const exists = Boolean(
      document.getElementById(parsed.anchorId)
      || document.querySelector(`[data-lab-id="${parsed.anchorId}"]`)
      || /^(ref|deep|lab|sec|fig)-/.test(parsed.anchorId),
    );
    if (exists) {
      return parsed.presetId ? `${parsed.anchorId}?preset=${encodeURIComponent(parsed.presetId)}` : parsed.anchorId;
    }
  }
  return findNearestAnchorId();
}

async function applyReferenceShotOverrides(forceReset = false): Promise<void> {
  const cards = document.querySelectorAll<HTMLElement>('[data-reference-shot]');
  if (cards.length === 0) return;
  const raw = safeLocalGet(CHAIN_KEY);
  if (!raw && !forceReset) return;
  try {
    const { REFERENCE_SHOT, sanitizeReferenceShot } = await import('@ptp/physics');
    let parsedRaw: unknown = {};
    if (raw) {
      try {
        parsedRaw = JSON.parse(raw);
      } catch {
        logEvent({ level: 'warn', code: 'CHAIN_OVERRIDE_INVALID' });
        parsedRaw = {};
      }
    }
    const overrides = sanitizeReferenceShot(parsedRaw);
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
      safeLocalRemove(CHAIN_KEY);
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

      if (!safeLocalSet(THEME_KEY, next)) {
        logEvent({ level: 'warn', code: 'THEME_PERSIST_FAILED' });
      }
    });
  });

  // Bilingual mirror switch with sessionStorage lab state handoff & explicit anchor preservation
  const langLink = document.querySelector<HTMLAnchorElement>('[data-locale-switch]');
  langLink?.addEventListener('click', (event) => {
    // Preserve native modifier clicks (Cmd/Ctrl/Shift/Alt/middle-click)
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.button !== 0) {
      return;
    }
    if (!runtimeController) return;
    const targetUrl = new URL(langLink.href, window.location.origin);
    const snap = runtimeController.captureHandoffSnapshot(normalizeMirrorRoute(targetUrl.pathname));
    const json = JSON.stringify(snap);
    const byteLen = typeof TextEncoder !== 'undefined' ? new TextEncoder().encode(json).byteLength : json.length * 2;
    if (byteLen <= MAX_HANDOFF_BYTES) {
      safeSessionSet(HANDOFF_KEY, json);
    }
    const anchor = resolveMirrorHash();
    if (anchor) {
      event.preventDefault();
      targetUrl.hash = anchor;
      window.location.assign(targetUrl.toString());
    }
  });

  // P2-18: Fire `ptp:interactive` ONLY after above-the-fold labs finish dynamic import & control binding
  void runtimeController.initialReady.then(() => {
    if (typeof performance !== 'undefined' && typeof performance.mark === 'function') {
      performance.mark('ptp:interactive');
    }
    markPtpReady();
  });
}
