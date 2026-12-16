import { RAD_PER_DEG } from '../data/constants.ts';

export interface CoatingLayer {
  readonly n: number;
  readonly thickness_nm: number;
}

export const MGF2_550NM = [{ n: 1.38, thickness_nm: 99.64 }] as const;
export const QHQ_550NM = [
  ...MGF2_550NM, { n: 2.10, thickness_nm: 130.95 }, { n: 1.65, thickness_nm: 83.33 },
] as const;

type Polarization = 's' | 'p';

function coatingPower(
  wavelength_nm: number, angle_deg: number, nIncident: number, nSubstrate: number,
  layers: readonly CoatingLayer[], polarization: Polarization,
) {
  const transverse2 = (nIncident * Math.sin(angle_deg * RAD_PER_DEG)) ** 2;
  if (transverse2 >= nSubstrate ** 2) return { R: 1, T: 0 };
  const admittance = (n: number) => {
    const normal = Math.sqrt(n ** 2 - transverse2);
    return polarization === 's' ? normal : n ** 2 / normal;
  };
  const eta0 = admittance(nIncident);
  const etaS = admittance(nSubstrate);
  // Matrix stored as [a, i*b; i*c, d] for real, nonabsorbing media.
  let a = 1;
  let b = 0;
  let c = 0;
  let d = 1;
  for (const layer of layers) {
    const n2 = layer.n ** 2;
    const normal2 = n2 - transverse2;
    const normal = Math.sqrt(Math.abs(normal2));
    const phaseScale = 2 * Math.PI * layer.thickness_nm / wavelength_nm;
    const phase = phaseScale * normal;
    const diagonal = normal2 >= 0 ? Math.cos(phase) : Math.cosh(phase);
    const sinc = normal === 0 ? phaseScale
      : (normal2 > 0 ? Math.sin(phase) : Math.sinh(phase)) / normal;
    const upper = polarization === 's' ? sinc : normal2 * sinc / n2;
    const lower = polarization === 's' ? normal2 * sinc : n2 * sinc;
    [a, b, c, d] = [
      a * diagonal - b * lower, a * upper + b * diagonal,
      c * diagonal + d * lower, d * diagonal - c * upper,
    ];
  }
  const den = (eta0 * a + etaS * d) ** 2 + (eta0 * etaS * b + c) ** 2;
  return {
    R: ((eta0 * a - etaS * d) ** 2 + (eta0 * etaS * b - c) ** 2) / den,
    T: 4 * eta0 * etaS / den,
  };
}

export function thinFilm(
  wavelength_nm: number, angle_deg: number, nIncident: number, nSubstrate: number,
  layers: readonly CoatingLayer[],
) {
  if (Math.abs(angle_deg) >= 90) return { Rs: 1, Rp: 1, Ravg: 1, Ts: 0, Tp: 0, Tavg: 0 };
  const s = coatingPower(wavelength_nm, angle_deg, nIncident, nSubstrate, layers, 's');
  const p = coatingPower(wavelength_nm, angle_deg, nIncident, nSubstrate, layers, 'p');
  return { Rs: s.R, Rp: p.R, Ravg: (s.R + p.R) / 2, Ts: s.T, Tp: p.T, Tavg: (s.T + p.T) / 2 };
}

export function lensTransmission(surfaceReflectance: number, interfaceCount: number): number {
  return (1 - surfaceReflectance) ** interfaceCount;
}

/** Reflectance-only ghost path weight. Other transmission losses and defocus are external. */
export function ghostPathIntensity(reflectances: ArrayLike<number>): number {
  if (!reflectances.length || reflectances.length % 2 !== 0) return 0;
  let intensity = 1;
  for (let i = 0; i < reflectances.length; i += 1) intensity *= reflectances[i]!;
  return intensity;
}

export function twoReflectionGhosts(reflectances: readonly number[]) {
  return reflectances.flatMap((front, i) => reflectances.slice(i + 1).map((rear, j) => ({
    frontSurface: i + 1, rearSurface: i + j + 2, intensity: front * rear,
  })));
}
