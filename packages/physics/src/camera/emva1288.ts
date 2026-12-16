import { conversionGain_uV_per_e } from './cmosPixel.ts';

export function conversionMode(capacitance_fF: number, voltageSwing_V: number, ...noise_uV: number[]) {
  const gain_uV_per_e = conversionGain_uV_per_e(capacitance_fF);
  return {
    gain_uV_per_e,
    readNoise_e: Math.hypot(...noise_uV) / gain_uV_per_e,
    fullWell_e: Math.floor(voltageSwing_V * 1e6 / gain_uV_per_e),
  };
}

export function dualConversionGain(
  iso: number, switchIso: number, baseCapacitance_fF: number, extraCapacitance_fF: number,
  voltageSwing_V: number, ...noise_uV: number[]
) {
  const high = iso >= switchIso;
  const capacitance_fF = baseCapacitance_fF + (high ? 0 : extraCapacitance_fF);
  return {
    mode: high ? 'HCG' as const : 'LCG' as const,
    capacitance_fF,
    ...conversionMode(capacitance_fF, voltageSwing_V, ...noise_uV),
  };
}

export function darkCurrent_e_s(
  referenceCurrent_e_s: number, referenceTemperature_C: number, temperature_C: number, doublingInterval_C = 7,
): number {
  return referenceCurrent_e_s * 2 ** ((temperature_C - referenceTemperature_C) / doublingInterval_C);
}

export interface EmvaSensor {
  readonly quantumEfficiency: number;
  readonly saturation_e: number;
  readonly readNoise_e: number;
  readonly gain_DN_per_e: number;
  readonly quantizationVariance_DN2?: number;
  readonly blackLevel_DN?: number;
  readonly darkCurrent_e_s?: number;
  readonly dsnu_DN?: number;
  readonly prnu?: number;
}

export function emva1288(sensor: EmvaSensor, incident_photons: number, exposure_s = 0) {
  const K = sensor.gain_DN_per_e;
  const dark_e = (sensor.darkCurrent_e_s ?? 0) * exposure_s;
  const darkMean_DN = (sensor.blackLevel_DN ?? 0) + K * dark_e;
  const darkVariance_DN2 = K ** 2 * (sensor.readNoise_e ** 2 + dark_e) + (sensor.quantizationVariance_DN2 ?? 1 / 12);
  const signal_e = incident_photons * sensor.quantumEfficiency;
  const signal_DN = K * signal_e;
  const temporalVariance_DN2 = darkVariance_DN2 + K * signal_DN;
  const totalVariance_DN2 = temporalVariance_DN2 + (sensor.dsnu_DN ?? 0) ** 2 + ((sensor.prnu ?? 0) * signal_DN) ** 2;
  const threshold_e = .5 + Math.sqrt(.25 + darkVariance_DN2 / K ** 2);
  const dynamicRange = sensor.saturation_e / threshold_e;
  return {
    signal_e, signal_DN, darkMean_DN, mean_DN: darkMean_DN + signal_DN, darkVariance_DN2,
    temporalVariance_DN2, totalVariance_DN2,
    temporalSnr: signal_DN === 0 ? 0 : signal_DN / Math.sqrt(temporalVariance_DN2),
    totalSnr: signal_DN === 0 ? 0 : signal_DN / Math.sqrt(totalVariance_DN2),
    threshold_e, threshold_photons: threshold_e / sensor.quantumEfficiency,
    saturation_photons: sensor.saturation_e / sensor.quantumEfficiency,
    shotLimitedPeakSnr: Math.sqrt(sensor.saturation_e),
    dynamicRange, dynamicRange_dB: 20 * Math.log10(dynamicRange), dynamicRange_stops: Math.log2(dynamicRange),
  };
}
