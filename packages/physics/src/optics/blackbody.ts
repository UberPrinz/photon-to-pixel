import {
  BOLTZMANN_J_K, ELEMENTARY_CHARGE_C, LIGHT_SPEED_m_s, PHOTOPIC_EFFICACY_lm_W,
  PLANCK_J_s, WIEN_nm_K,
} from '../data/constants.ts';
import { cie1931At_nm } from '../data/spectral.ts';

export function photonEnergy_J(wavelength_nm: number): number {
  return PLANCK_J_s * LIGHT_SPEED_m_s / (wavelength_nm * 1e-9);
}

export function photonEnergy_eV(wavelength_nm: number): number {
  return photonEnergy_J(wavelength_nm) / ELEMENTARY_CHARGE_C;
}

export function blackbodyRadiance_W_sr_m2_nm(wavelength_nm: number, temperature_K: number): number {
  const wavelength_m = wavelength_nm * 1e-9;
  const exponent = photonEnergy_J(wavelength_nm) / (BOLTZMANN_J_K * temperature_K);
  return 2e-9 * PLANCK_J_s * LIGHT_SPEED_m_s ** 2 / (wavelength_m ** 5 * Math.expm1(exponent));
}

export function wienPeak_nm(temperature_K: number): number {
  return WIEN_nm_K / temperature_K;
}

export function luminousFlux_lm(power_W: number, wavelength_nm: number): number {
  return PHOTOPIC_EFFICACY_lm_W * power_W * cie1931At_nm(wavelength_nm)[1];
}

export type Spectrum = (wavelength_nm: number) => number;

/** Trapezoidal integration including a final partial interval. */
export function integrateSpectrum_nm(
  spectrum: Spectrum, reflectance: Spectrum, start_nm = 380, end_nm = 780, step_nm = 1,
): number {
  if (!(step_nm > 0) || !(start_nm + step_nm > start_nm) || !(end_nm >= start_nm)
      || ![start_nm, end_nm, step_nm].every(Number.isFinite)) throw new RangeError('SPECTRAL_GRID');
  let integral = 0;
  let left_nm = start_nm;
  let left = spectrum(left_nm) * reflectance(left_nm);
  for (let i = 1; left_nm < end_nm; i += 1) {
    const right_nm = Math.min(start_nm + i * step_nm, end_nm);
    const right = spectrum(right_nm) * reflectance(right_nm);
    integral += (left + right) * (right_nm - left_nm) / 2;
    left = right;
    left_nm = right_nm;
  }
  return integral;
}
