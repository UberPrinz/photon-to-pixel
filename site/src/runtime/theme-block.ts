import type { LinearRgb, ThemeBlock, ThemeMode } from '@ptp/lab-contract';

function srgbChannelToLinear(c: number): number {
  const x = Math.min(1, Math.max(0, c));
  return x <= 0.04045 ? x / 12.92 : Math.pow((x + 0.055) / 1.055, 2.4);
}

export function hexToLinearRgb(hex: string): LinearRgb {
  const clean = hex.trim().replace(/^#/, '');
  const full = clean.length === 3
    ? clean.split('').map((c) => `${c}${c}`).join('')
    : clean;
  const num = Number.parseInt(full, 16);
  const r = ((num >> 16) & 255) / 255;
  const g = ((num >> 8) & 255) / 255;
  const b = (num & 255) / 255;
  return [
    srgbChannelToLinear(r),
    srgbChannelToLinear(g),
    srgbChannelToLinear(b),
  ] as const;
}

export function getThemeBlock(theme: ThemeMode): ThemeBlock {
  if (theme === 'light') {
    return {
      uTheme: 1,
      uPaper: hexToLinearRgb('#fcfaf4'),
      uInk: hexToLinearRgb('#191816'),
      uAccent: hexToLinearRgb('#a85200'),
      uGlowFloor: 0.58,
      uInkGain: 2.45,
    };
  }
  return {
    uTheme: 0,
    uPaper: hexToLinearRgb('#141820'),
    uInk: hexToLinearRgb('#edf0f5'),
    uAccent: hexToLinearRgb('#f5a623'),
    uGlowFloor: 0.0,
    uInkGain: 1.15,
  };
}

export function packThemeBlockStd140(block: ThemeBlock): Float32Array {
  return new Float32Array([
    block.uTheme, block.uGlowFloor, block.uInkGain, 0,
    block.uPaper[0], block.uPaper[1], block.uPaper[2], 1,
    block.uInk[0], block.uInk[1], block.uInk[2], 1,
    block.uAccent[0], block.uAccent[1], block.uAccent[2], 1,
  ]);
}
