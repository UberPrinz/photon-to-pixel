import { cie1931At_nm, coneFundamentalsAt_nm, type Tristimulus } from '../data/spectral.ts';
import { integrateSpectrum_nm, type Spectrum } from './blackbody.ts';

// Wyman, Sloan & Shirley (2013), Eq. 4. Table and GPU code use the same lobes.
export const WYMAN_LOBES = [
  [[.362, 442, .0624, .0374], [1.056, 599.8, .0264, .0323], [-.065, 501.1, .0490, .0382]],
  [[.821, 568.8, .0213, .0247], [.286, 530.9, .0613, .0322]],
  [[1.217, 437, .0845, .0278], [.681, 459, .0385, .0725]],
] as const;

function wymanChannel(wavelength_nm: number, lobes: readonly (readonly [number, number, number, number])[]): number {
  let sum = 0;
  for (const [amplitude, center_nm, left_nm_inv, right_nm_inv] of lobes) {
    const offset_nm = wavelength_nm - center_nm;
    const t = offset_nm * (offset_nm < 0 ? left_nm_inv : right_nm_inv);
    sum += amplitude * Math.exp(-.5 * t * t);
  }
  return sum;
}

export function wavelengthToXyzWyman(wavelength_nm: number): Tristimulus {
  return [
    wymanChannel(wavelength_nm, WYMAN_LOBES[0]),
    wymanChannel(wavelength_nm, WYMAN_LOBES[1]),
    wymanChannel(wavelength_nm, WYMAN_LOBES[2]),
  ];
}

type Observer = (wavelength_nm: number) => Tristimulus;

export function spectrumToTristimulus(
  spectrum: Spectrum, observer: Observer, start_nm: number, end_nm: number, step_nm: number,
): Tristimulus {
  const integrateChannel = (channel: 0 | 1 | 2) => integrateSpectrum_nm(
    spectrum, wavelength_nm => observer(wavelength_nm)[channel], start_nm, end_nm, step_nm,
  );
  return [integrateChannel(0), integrateChannel(1), integrateChannel(2)];
}

export function spectrumToXyz(spectrum: Spectrum, observer = cie1931At_nm): Tristimulus {
  return spectrumToTristimulus(spectrum, observer, 360, 830, 1);
}

export function spectrumToLms(spectrum: Spectrum): Tristimulus {
  return spectrumToTristimulus(spectrum, coneFundamentalsAt_nm, 390, 830, 1);
}

export function xyzToXy([X, Y, Z]: Tristimulus): readonly [number, number] {
  const sum = X + Y + Z;
  return sum === 0 ? [0, 0] : [X / sum, Y / sum];
}

export function metamerMatch(
  lightA: Spectrum, lightB: Spectrum, tolerance = 1e-3, reflectance: Spectrum = () => 1,
) {
  const xyzA = spectrumToXyz(wavelength_nm => lightA(wavelength_nm) * reflectance(wavelength_nm));
  const xyzB = spectrumToXyz(wavelength_nm => lightB(wavelength_nm) * reflectance(wavelength_nm));
  const distance = Math.hypot(xyzA[0] - xyzB[0], xyzA[1] - xyzB[1], xyzA[2] - xyzB[2]);
  const scale = Math.max(Math.hypot(...xyzA), Math.hypot(...xyzB));
  const relativeDistance = scale > 0 ? distance / scale : 0;
  return { xyzA, xyzB, relativeDistance, matches: relativeDistance <= tolerance };
}
