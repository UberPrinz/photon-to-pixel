import { CIE_1931_XYZ, CIE_2006_LMS, CIE_D50, CIE_D65, CIE_A } from './cieTables.ts';

export { CIE_1931_XYZ, CIE_2006_LMS, CIE_D50, CIE_D65, CIE_A };
export { MACBETH_REFLECTANCE } from './macbeth.ts';

export type Tristimulus = readonly [number, number, number];

export interface SpectralTable {
  readonly start_nm: number;
  readonly step_nm: number;
  readonly channels: number;
  readonly samples: ArrayLike<number>;
}

export function spectralSample_nm(table: SpectralTable, wavelength_nm: number, channel = 0): number {
  const index = (wavelength_nm - table.start_nm) / table.step_nm;
  const last = table.samples.length / table.channels - 1;
  if (index < 0 || index > last || !Number.isFinite(index)) return 0;
  const lo = Math.floor(index);
  const a = table.samples[lo * table.channels + channel]!;
  if (index === lo) return a;
  const b = table.samples[(lo + 1) * table.channels + channel]!;
  return a + (b - a) * (index - lo);
}

function tristimulusSample_nm(table: SpectralTable, wavelength_nm: number): Tristimulus {
  return [
    spectralSample_nm(table, wavelength_nm, 0),
    spectralSample_nm(table, wavelength_nm, 1),
    spectralSample_nm(table, wavelength_nm, 2),
  ];
}

export function cie1931At_nm(wavelength_nm: number): Tristimulus {
  return tristimulusSample_nm(CIE_1931_XYZ, wavelength_nm);
}

export function coneFundamentalsAt_nm(wavelength_nm: number): Tristimulus {
  return tristimulusSample_nm(CIE_2006_LMS, wavelength_nm);
}

export const STANDARD_ILLUMINANTS = { A: CIE_A, D50: CIE_D50, D65: CIE_D65 } as const;
