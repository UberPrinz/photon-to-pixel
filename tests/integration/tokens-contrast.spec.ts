import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const TOKENS_PATH = path.resolve(process.cwd(), 'site/src/styles/tokens.css');

function parseThemeTokens(css: string): { dark: Map<string, string>; light: Map<string, string> } {
  const darkMatch = css.match(/:root,[\s\S]*?\{([\s\S]*?)\n\}/);
  const lightMatch = css.match(/html\[data-theme='light'\],[\s\S]*?\{([\s\S]*?)\n\}/);
  if (!darkMatch?.[1] || !lightMatch?.[1]) {
    throw new Error('Could not locate dark and light token blocks in site/src/styles/tokens.css');
  }

  const extract = (block: string) => {
    const map = new Map<string, string>();
    for (const [, name, value] of block.matchAll(/(--[\w-]+)\s*:\s*([^;]+);/g)) {
      map.set(name.trim(), value.trim());
    }
    return map;
  };

  return {
    dark: extract(darkMatch[1]),
    light: extract(lightMatch[1]),
  };
}

function resolveVar(map: Map<string, string>, token: string, depth = 0): string {
  if (depth > 8) throw new Error(`Cyclic CSS var: ${token}`);
  const raw = map.get(token);
  if (!raw) throw new Error(`Missing token: ${token}`);
  const varMatch = raw.match(/^var\((--[\w-]+)\)$/);
  if (varMatch?.[1]) return resolveVar(map, varMatch[1], depth + 1);
  return raw;
}

function hexToRgb(hex: string): [number, number, number] {
  const clean = hex.trim().replace(/^#/, '');
  const full = clean.length === 3 ? clean.split('').map((c) => `${c}${c}`).join('') : clean;
  if (!/^[0-9a-fA-F]{6}$/.test(full)) {
    throw new Error(`Expected 6-digit hex color, got "${hex}"`);
  }
  const n = Number.parseInt(full, 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

function relativeLuminance(hex: string): number {
  const [r, g, b] = hexToRgb(hex).map((ch) => {
    const s = ch / 255;
    return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
  });
  return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
}

function contrastRatio(fgHex: string, bgHex: string): number {
  const l1 = relativeLuminance(fgHex);
  const l2 = relativeLuminance(bgHex);
  const hi = Math.max(l1, l2);
  const lo = Math.min(l1, l2);
  return (hi + 0.05) / (lo + 0.05);
}

describe('WCAG 2.2 AA Token Contrast (site/src/styles/tokens.css)', () => {
  const css = readFileSync(TOKENS_PATH, 'utf8');
  const themes = parseThemeTokens(css);

  const textPairs: readonly [string, string][] = [
    ['--text-primary', '--surface-0'],
    ['--text-primary', '--surface-1'],
    ['--text-secondary', '--surface-0'],
    ['--text-secondary', '--surface-1'],
    ['--text-tertiary', '--surface-0'],
    ['--text-tertiary', '--surface-1'],
    ['--anatomy-text', '--anatomy-card'],
    ['--anatomy-muted', '--anatomy-card'],
    ['--anatomy-strong', '--anatomy-card'],
    ['--text-on-cavity', '--surface-cavity'],
    ['--text-muted-on-cavity', '--surface-cavity'],
    ['--text-on-accent', '--accent-optical'],
    ['--accent-optical', '--surface-0'],
    ['--accent-optical', '--surface-1'],
    ['--accent-signal', '--surface-0'],
    ['--accent-signal', '--surface-1'],
    ['--accent-emerald', '--surface-0'],
    ['--accent-crimson', '--surface-0'],
  ];

  const uiPairs: readonly [string, string][] = [
    ['--border-control', '--surface-0'],
    ['--border-control', '--surface-1'],
    ['--border-strong', '--surface-1'],
    ['--focus-ring', '--surface-0'],
    ['--focus-ring', '--surface-1'],
    ['--anatomy-hi', '--anatomy-card'],
    ['--anatomy-mid', '--anatomy-card'],
  ];

  for (const themeName of ['dark', 'light'] as const) {
    it(`${themeName}: all text pairs satisfy >= 4.5:1 WCAG AA`, () => {
      const map = themes[themeName];
      for (const [fg, bg] of textPairs) {
        const fgHex = resolveVar(map, fg);
        const bgHex = resolveVar(map, bg);
        const ratio = contrastRatio(fgHex, bgHex);
        expect(ratio, `${themeName} ${fg} (${fgHex}) on ${bg} (${bgHex}) = ${ratio.toFixed(2)}:1`).toBeGreaterThanOrEqual(4.5);
      }
    });

    it(`${themeName}: all UI/control/stroke pairs satisfy >= 3.0:1 WCAG AA`, () => {
      const map = themes[themeName];
      for (const [fg, bg] of uiPairs) {
        const fgHex = resolveVar(map, fg);
        const bgHex = resolveVar(map, bg);
        const ratio = contrastRatio(fgHex, bgHex);
        expect(ratio, `${themeName} ${fg} (${fgHex}) on ${bg} (${bgHex}) = ${ratio.toFixed(2)}:1`).toBeGreaterThanOrEqual(3.0);
      }
    });
  }
});
