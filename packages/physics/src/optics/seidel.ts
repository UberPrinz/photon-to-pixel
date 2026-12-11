import { FRAUNHOFER_nm } from '../data/constants.ts';
import { OPTICAL_GLASS, sellmeierIndex, type GlassId } from '../data/glass.ts';
import type { Asphere } from '../data/lenses.ts';

export interface SeidelCoefficients {
  readonly spherical_um: number;
  readonly coma_um: number;
  readonly astigmatism_um: number;
  readonly fieldCurvature_um: number;
  readonly distortion_um: number;
}

/** Pupil coordinates are normalized, with x along the field meridian. */
export function seidelOpd_um(x: number, y: number, field: number, c: SeidelCoefficients): number {
  const rho2 = x * x + y * y;
  const hx = field * x;
  return c.spherical_um * rho2 * rho2 + c.coma_um * hx * rho2
    + c.astigmatism_um * hx * hx + c.fieldCurvature_um * field * field * rho2
    + c.distortion_um * field * field * hx;
}

export function asphereSagAndSlope(r_mm: number, radius_mm: number, shape?: Asphere) {
  const r2 = r_mm * r_mm;
  const curvature_mm_inv = 1 / radius_mm;
  const root = Math.sqrt(1 - (1 + (shape?.conic ?? 0)) * curvature_mm_inv ** 2 * r2);
  const a4 = shape?.A4_mm3_inv ?? 0;
  const a6 = shape?.A6_mm5_inv ?? 0;
  const a8 = shape?.A8_mm7_inv ?? 0;
  return {
    sag_mm: curvature_mm_inv * r2 / (1 + root) + r2 * r2 * (a4 + r2 * (a6 + r2 * a8)),
    slope: curvature_mm_inv * r_mm / root + r_mm * r2 * (4 * a4 + r2 * (6 * a6 + 8 * r2 * a8)),
  };
}

export function asphereSag_mm(r_mm: number, radius_mm: number, shape?: Asphere): number {
  return asphereSagAndSlope(r_mm, radius_mm, shape).sag_mm;
}

export function achromatPowers_mm_inv(focalLength_mm: number, positiveVd: number, negativeVd: number) {
  const scale = 1 / (focalLength_mm * (positiveVd - negativeVd));
  return [positiveVd * scale, -negativeVd * scale] as const;
}

export function secondarySpectrum_mm(
  focalLength_mm: number, positiveVd: number, negativeVd: number, positivePgF: number, negativePgF: number,
): number {
  return -focalLength_mm * (positivePgF - negativePgF) / (positiveVd - negativeVd);
}

/** Thin, contacting elements. Exact dispersion evaluated with catalog Sellmeier coefficients. */
export function chromaticDoubletFocus_mm(
  focalLength_mm: number, positive: GlassId, negative: GlassId, wavelength_nm: number,
): number {
  const [a, b] = [OPTICAL_GLASS[positive], OPTICAL_GLASS[negative]];
  const ndA = sellmeierIndex(FRAUNHOFER_nm.d, a);
  const ndB = sellmeierIndex(FRAUNHOFER_nm.d, b);
  const abbe = (glass: typeof a, nd: number) =>
    (nd - 1) / (sellmeierIndex(FRAUNHOFER_nm.F, glass) - sellmeierIndex(FRAUNHOFER_nm.C, glass));
  const [pa, pb] = achromatPowers_mm_inv(focalLength_mm, abbe(a, ndA), abbe(b, ndB));
  return 1 / (pa * (sellmeierIndex(wavelength_nm, a) - 1) / (ndA - 1)
    + pb * (sellmeierIndex(wavelength_nm, b) - 1) / (ndB - 1));
}

/** Area-weighted RMS in µm with the pupil's mean piston removed. */
export function seidelRms_um(field: number, c: SeidelCoefficients): number {
  const H2 = field * field;
  const spherical = c.spherical_um;
  const curvature = H2 * (c.fieldCurvature_um + c.astigmatism_um / 2);
  const astigmatism = H2 * c.astigmatism_um / 2;
  const coma = field * c.coma_um;
  const tilt = H2 * field * c.distortion_um;
  // Uniform unit disk: rho² is uniform on [0,1]; azimuthal harmonics are orthogonal.
  const radialVariance = (spherical + curvature) ** 2 / 12 + spherical ** 2 / 180;
  const asymmetricVariance = astigmatism ** 2 / 6 + coma ** 2 / 72 + (coma / 3 + tilt / 2) ** 2;
  return Math.sqrt(radialVariance + asymmetricVariance);
}

type GlassTriplet = readonly [GlassId, GlassId, GlassId];

/** Thin triplet powers at d, enforcing equal first-order powers at F, C and g. */
export function apochromatPowers_mm_inv(focalLength_mm: number, glasses: GlassTriplet) {
  const dispersion = (id: GlassId) => {
    const glass = OPTICAL_GLASS[id];
    const nd = sellmeierIndex(FRAUNHOFER_nm.d, glass);
    const nF = sellmeierIndex(FRAUNHOFER_nm.F, glass);
    const nC = sellmeierIndex(FRAUNHOFER_nm.C, glass);
    const ng = sellmeierIndex(FRAUNHOFER_nm.g, glass);
    return [(nF - nC) / (nd - 1), (ng - nF) / (nd - 1)] as const;
  };
  const [a, u] = dispersion(glasses[0]);
  const [b, v] = dispersion(glasses[1]);
  const [c, w] = dispersion(glasses[2]);
  const p = b * w - c * v;
  const q = c * u - a * w;
  const r = a * v - b * u;
  const normalization = focalLength_mm * (p + q + r);
  if (normalization === 0) throw new RangeError('APO_DISPERSION_SINGULAR');
  return [p / normalization, q / normalization, r / normalization] as const;
}

export function chromaticTripletFocus_mm(focalLength_mm: number, glasses: GlassTriplet, wavelength_nm: number): number {
  const powers = apochromatPowers_mm_inv(focalLength_mm, glasses);
  return 1 / glasses.reduce((sum, id, i) => {
    const glass = OPTICAL_GLASS[id];
    const dispersionRatio = (sellmeierIndex(wavelength_nm, glass) - 1) / (sellmeierIndex(FRAUNHOFER_nm.d, glass) - 1);
    return sum + powers[i]! * dispersionRatio;
  }, 0);
}
