export function rayleighPinholeDiameter_mm(imageDistance_mm: number, wavelength_nm: number): number {
  return 1.9 * Math.sqrt(imageDistance_mm * wavelength_nm * 1e-6);
}

export function petzvalPinholeDiameter_mm(imageDistance_mm: number, wavelength_nm: number): number {
  return Math.sqrt(2 * imageDistance_mm * wavelength_nm * 1e-6);
}

export function pinholeBlur_mm(diameter_mm: number, imageDistance_mm: number, wavelength_nm: number) {
  return {
    geometric_mm: diameter_mm,
    diffraction_mm: 2.44 * wavelength_nm * 1e-6 * imageDistance_mm / diameter_mm,
  };
}
