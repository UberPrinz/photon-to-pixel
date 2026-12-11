import { SILICON_EXTINCTION } from './greenSilicon.ts';
import { spectralSample_nm } from './spectral.ts';

// Representative ranges from research/02 §5.2.2, and DCG steps from §5.3.1.
export const SENSOR_BASELINES = {
  fullFrame24MP: {
    size_mm: [35.9, 24], pitch_um: [5.94, 5.94], fullWell_e: [95000, 120000],
    readNoise_e: [1.2, 2.5],
    dcg: { isoSwitch: 640, lowReadNoise_e: [2.2, 2.5], highReadNoise_e: [1.2, 1.4] },
  },
  fullFrame61MP: {
    size_mm: [35.7, 23.8], pitch_um: [3.76, 3.76], fullWell_e: [35000, 51000],
    readNoise_e: [1.1, 3.8],
    dcg: { isoSwitch: 320, lowReadNoise_e: [3.5, 3.8], highReadNoise_e: [1.1, 1.2] },
  },
  apsC26MP: { size_mm: [23.5, 15.7], pitch_um: [3.76, 3.76], fullWell_e: [50000, 51000], readNoise_e: [1.1, 3.5] },
  oneInch20MP: { size_mm: [13.2, 8.8], pitch_um: [2.4, 2.4], fullWell_e: [15000, 15000], readNoise_e: [1.5, 3] },
  phone50MP: { size_mm: [9.8, 7.3], pitch_um: [1.2, 1.22], fullWell_e: [3500, 5000], readNoise_e: [1, 2] },
} as const;

// Idealized circuit and sensor settings used in the research fixtures.
export const DCG_CIRCUIT = { lowCapacitance_fF: 8, highCapacitance_fF: 2 } as const;
export const DCG_EMVA_MODES = {
  low: { saturation_e: 50000, readNoise_e: 2.5, gain_DN_per_e: .30 },
  high: { saturation_e: 12500, readNoise_e: 1.2, gain_DN_per_e: 1.20 },
} as const;

export const SILICON_DOSSIER_ALPHA_cm_inv = { 450: 25500, 550: 6390, 650: 2790 } as const;

const siliconExtinctionTable = { start_nm: 250, step_nm: 10, channels: 1, samples: SILICON_EXTINCTION };

export function siliconAbsorptionCoefficient_cm_inv(wavelength_nm: number): number {
  const max_nm = 250 + 10 * (SILICON_EXTINCTION.length - 1);
  if (!(wavelength_nm >= 250 && wavelength_nm <= max_nm)) return NaN;
  return 4 * Math.PI * spectralSample_nm(siliconExtinctionTable, wavelength_nm) * 1e7 / wavelength_nm;
}
