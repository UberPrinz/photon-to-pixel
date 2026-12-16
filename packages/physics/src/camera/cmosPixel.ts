import { BOLTZMANN_J_K, ELEMENTARY_CHARGE_C, RAD_PER_DEG } from '../data/constants.ts';
import { siliconAbsorptionCoefficient_cm_inv } from '../data/sensor.ts';

export function microlensShift(
  imageHeight_mm: number, pupilDistance_mm: number, stackHeight_um: number, stackIndex: number,
) {
  const cra_rad = Math.atan2(imageHeight_mm, pupilDistance_mm);
  const inside_rad = Math.asin(Math.sin(cra_rad) / stackIndex);
  return {
    CRA_deg: cra_rad / RAD_PER_DEG,
    theta_in_deg: inside_rad / RAD_PER_DEG,
    shift_exact_nm: 1000 * stackHeight_um * Math.tan(inside_rad),
    shift_paraxial_nm: 1000 * stackHeight_um * Math.tan(cra_rad) / stackIndex,
  };
}

export function siliconAbsorptionDepth_um(alpha_cm_inv: number): number {
  return 1e4 / alpha_cm_inv;
}

export function siliconTransmission(alpha_cm_inv: number, depth_um: number): number {
  return Math.exp(-alpha_cm_inv * depth_um * 1e-4);
}

export function siliconAbsorbedFraction(alpha_cm_inv: number, depth_um: number): number {
  return -Math.expm1(-alpha_cm_inv * depth_um * 1e-4);
}

export function siliconTransmissionAt_nm(wavelength_nm: number, depth_um: number): number {
  return siliconTransmission(siliconAbsorptionCoefficient_cm_inv(wavelength_nm), depth_um);
}

export function conversionGain_uV_per_e(capacitance_fF: number): number {
  return ELEMENTARY_CHARGE_C * 1e21 / capacitance_fF;
}

export function resetNoise_V(temperature_K: number, capacitance_fF: number): number {
  return Math.sqrt(BOLTZMANN_J_K * temperature_K / (capacitance_fF * 1e-15));
}

export function fourTransistorReadout(
  photoelectrons_e: number, capacitance_fF: number, reference_V: number, offset_V: number,
  frozenResetNoise_V: number, resetReadNoise_V = 0, signalReadNoise_V = 0,
) {
  const baseline_V = reference_V + offset_V + frozenResetNoise_V;
  const transfer_V = photoelectrons_e * conversionGain_uV_per_e(capacitance_fF) * 1e-6;
  return {
    resetSample_V: baseline_V + resetReadNoise_V,
    signalSample_V: baseline_V - transfer_V + signalReadNoise_V,
    cds_V: transfer_V + (resetReadNoise_V - signalReadNoise_V),
  };
}
