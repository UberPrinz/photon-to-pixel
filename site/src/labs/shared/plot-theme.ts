import type { ThemeMode } from '@ptp/lab-contract';
import { optics } from '@ptp/physics';

export interface PlotPalette {
  bg: string;
  panel: string;
  grid: string;
  axis: string;
  text: string;
  muted: string;
  amber: string;
  cyan: string;
  emerald: string;
  crimson: string;
  violet: string;
}

export function getPlotPalette(theme: ThemeMode): PlotPalette {
  if (theme === 'light') {
    return {
      bg: '#fcfaf4',
      panel: '#f2ece0',
      grid: 'rgba(82, 77, 69, 0.16)',
      axis: 'rgba(45, 41, 36, 0.55)',
      text: '#191816',
      muted: '#524d45',
      amber: '#a85200',
      cyan: '#0369a1',
      emerald: '#047857',
      crimson: '#be123c',
      violet: '#6d28d9',
    };
  }
  return {
    bg: '#10141c',
    panel: '#161c27',
    grid: 'rgba(164, 175, 194, 0.14)',
    axis: 'rgba(164, 175, 194, 0.5)',
    text: '#edf0f5',
    muted: '#a4afc2',
    amber: '#f5a623',
    cyan: '#38bdf8',
    emerald: '#34d399',
    crimson: '#fb7185',
    violet: '#a78bfa',
  };
}

/** Convert linear XYZ to clamped sRGB CSS hex/rgb string using IEC 61966-2-1 sRGB matrix + OETF. */
export function xyzToSrgbCss(xyz: readonly [number, number, number], exposure = 1): string {
  const [X, Y, Z] = xyz;
  const rLin = (3.24096994 * X - 1.53738318 * Y - 0.49861076 * Z) * exposure;
  const gLin = (-0.96924364 * X + 1.8759675 * Y + 0.04155506 * Z) * exposure;
  const bLin = (0.05563008 * X - 0.20397696 * Y + 1.05697151 * Z) * exposure;
  const maxC = Math.max(1e-6, rLin, gLin, bLin);
  const scale = maxC > 1 ? 1 / maxC : 1;
  const oetf = (v: number) => {
    const c = Math.max(0, Math.min(1, v * scale));
    return c <= 0.0031308 ? 12.92 * c : 1.055 * c ** (1 / 2.4) - 0.055;
  };
  const r = Math.round(oetf(rLin) * 255);
  const g = Math.round(oetf(gLin) * 255);
  const b = Math.round(oetf(bLin) * 255);
  return `rgb(${r}, ${g}, ${b})`;
}

/** Convert single spectral wavelength (nm) to sRGB CSS color via Wyman (2013) CMF. */
export function wavelengthToSrgbCss(nm: number): string {
  const xyz = optics.wavelengthToXyzWyman(nm);
  return xyzToSrgbCss(xyz, 1.4);
}
