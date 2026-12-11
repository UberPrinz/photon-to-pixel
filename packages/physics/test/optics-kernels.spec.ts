import { expect, it } from 'vitest';
import {
  CIE_1931_XYZ, CIE_2006_LMS, FLUORITE_APO_50MM, FRAUNHOFER_nm, OPTICAL_GLASS, STANDARD_ILLUMINANTS,
  cie1931At_nm, coneFundamentalsAt_nm, sellmeierIndex, spectralSample_nm,
} from '../src/data/index.ts';
import {
  airyIntensity, airyRadius_um, asphereSag_mm, besselJ1, catEyeVignetting, chromaticDoubletFocus_mm,
  chromaticTripletFocus_mm, circularMtf, doubleGaussSpot_mm, fresnelDielectric, ghostPathIntensity,
  intersectSurface, metamerMatch, refract, spectrumToXyz, thinFilm, twoReflectionGhosts, xyzToXy,
} from '../src/optics/index.ts';
import {
  chroma420Target, grayRamp, hdrNeonScene, macbethColorChecker, macbethPatchXyz, sampleBayerRggb,
  siemensStar, slantedEdge, slantedGrating,
} from '../src/patterns/index.ts';

it('reconstructs the d-line and Abbe catalog values from all fourteen Sellmeier records', () => {
  expect(Object.keys(OPTICAL_GLASS)).toHaveLength(14);
  for (const [name, glass] of Object.entries(OPTICAL_GLASS)) {
    const nd = sellmeierIndex(FRAUNHOFER_nm.d, glass);
    const nF = sellmeierIndex(FRAUNHOFER_nm.F, glass);
    const nC = sellmeierIndex(FRAUNHOFER_nm.C, glass);
    expect(nd, name).toBeCloseTo(glass.nd, 5);
    expect((nd - 1) / (nF - nC), name).toBeCloseTo(glass.Vd, 2);
  }
});

it('samples CIE tables and integrates the three standard white points', () => {
  expect(CIE_1931_XYZ.samples.length / 3).toBe(471);
  expect(CIE_2006_LMS.samples.length / 3).toBe(89);
  expect(cie1931At_nm(555)[1]).toBe(1);
  expect(coneFundamentalsAt_nm(830)[2]).toBe(0);
  expect(cie1931At_nm(350)).toEqual([0, 0, 0]);
  const expected = { A: [.44757, .40745], D50: [.34567, .35850], D65: [.31271, .32902] };
  for (const id of ['A', 'D50', 'D65'] as const) {
    const table = STANDARD_ILLUMINANTS[id];
    expect(spectralSample_nm(table, 560)).toBe(100);
    const [x, y] = xyzToXy(spectrumToXyz(nm => spectralSample_nm(table, nm)));
    expect(x).toBeCloseTo(expected[id][0]!, 4);
    expect(y).toBeCloseTo(expected[id][1]!, 4);
  }
  expect(metamerMatch(() => 1, () => 1).matches).toBe(true);
  expect(metamerMatch(() => 1, nm => nm > 550 ? 2 : 0).matches).toBe(false);
});

it('checks J1 through both algorithm transitions against libm and resolves the first Airy minimum', () => {
  const samples = [[1, .4400505857449335], [8, .2346363468539146], [8.0001, .2346505777364732],
    [20, .06683312417585002], [31.9999, -.026602919356460027], [32, -.026589028475905278],
    [100, -.07714535201411217], [10000, .0036474507555295803], [1e12, -7.913802683850442e-7]] as const;
  for (const [x, expected] of samples) {
    expect(besselJ1(x)).toBeCloseTo(expected, 14);
    expect(besselJ1(-x)).toBeCloseTo(-expected, 14);
  }
  const radius_um = airyRadius_um(550, 2.8);
  expect(airyIntensity(radius_um, 550, 2.8)).toBeLessThan(1e-28);
  expect(airyIntensity(0, 550, 2.8)).toBe(1);
  expect(circularMtf(1 - Number.EPSILON)).toBeGreaterThan(0);
  expect(circularMtf(1)).toBe(0);
});

it('solves signed asphere intersections and total internal reflection', () => {
  const asphere = { conic: -1, A4_mm3_inv: 1e-5 };
  const hit = intersectSurface(
    { origin_mm: [3, 4, -10], direction: [0, 0, 2] }, 0,
    { radius_mm: -50, gap_mm: 0, semiDiameter_mm: 10, mediumAfter: 1.5, asphere },
  )!;
  expect(hit.point_mm[2]).toBeCloseTo(asphereSag_mm(5, -50, asphere), 10);
  expect(Math.hypot(...hit.normal)).toBeCloseTo(1, 14);
  expect(refract([1, 0, 1], [0, 0, -1], 1.5, 1)).toBeNull();
  expect(refract([0, 0, 1], [0, 0, -1], 1, 1.5)).toEqual([0, 0, 1]);
});

it('propagates spot clipping, and recovers power balance for lossless and tunneling films', () => {
  const center = doubleGaussSpot_mm(0, 16);
  const offAxis = doubleGaussSpot_mm(20, 16);
  expect(center.points_mm).toHaveLength(center.transmittedCount * 2);
  expect(offAxis.transmittedCount).toBeLessThan(center.transmittedCount);
  expect(catEyeVignetting(0, 10, 5, 5)).toBe(1);
  expect(catEyeVignetting(70, 10, 5, 5)).toBe(0);
  const bare = thinFilm(550, 38, 1, 1.5168, []);
  expect(bare.Rs).toBeCloseTo(fresnelDielectric(38, 1, 1.5168).Rs, 14);
  for (const n of [1.38, 1]) {
    const film = thinFilm(550, 50, 1.5, 1.5, [{ n, thickness_nm: 100 }]);
    expect(film.Rs + film.Ts).toBeCloseTo(1, 14);
    expect(film.Rp + film.Tp).toBeCloseTo(1, 14);
  }
  expect(twoReflectionGhosts(Array.from({ length: 20 }, () => .002))).toHaveLength(190);
  expect(ghostPathIntensity([.04, .04])).toBeCloseTo(.0016, 14);
  expect(ghostPathIntensity([.04])).toBe(0);
});

it('achromatizes F and C in a doublet, and F, C and g in the fluorite triplet', () => {
  const doublet = (nm: number) => chromaticDoubletFocus_mm(50, 'N-BK7', 'N-F2', nm);
  expect(doublet(FRAUNHOFER_nm.F)).toBeCloseTo(doublet(FRAUNHOFER_nm.C), 12);
  expect(doublet(FRAUNHOFER_nm.d)).toBeCloseTo(50, 12);
  expect(Math.abs(doublet(FRAUNHOFER_nm.g) - doublet(FRAUNHOFER_nm.F))).toBeGreaterThan(.05);
  const triplet = (nm: number) => chromaticTripletFocus_mm(50, FLUORITE_APO_50MM.glasses, nm);
  expect(triplet(FRAUNHOFER_nm.d)).toBeCloseTo(50, 12);
  expect(triplet(FRAUNHOFER_nm.C)).toBeCloseTo(triplet(FRAUNHOFER_nm.F), 12);
  expect(triplet(FRAUNHOFER_nm.g)).toBeCloseTo(triplet(FRAUNHOFER_nm.F), 12);
});

it('generates deterministic odd-sized patterns, retaining CFA phase and unclipped HDR', () => {
  expect(siemensStar(7, 5)).toEqual(siemensStar(7, 5));
  expect(slantedGrating(7, 5)).toHaveLength(35);
  expect([...slantedEdge(4, 1, 0)]).toEqual([0, 0, 1, 1]);
  expect([...grayRamp(3, 1)]).toEqual([0, .5, 1]);
  const rgb = Array.from({ length: 12 }, (_, i) => 1 + i % 3);
  expect([...sampleBayerRggb(rgb, 2, 2)]).toEqual([1, 2, 2, 3]);
  expect([...sampleBayerRggb(rgb, 2, 2, 1, 0)]).toEqual([2, 1, 3, 2]);
  expect(Math.max(...hdrNeonScene(31, 29))).toBeGreaterThan(20);
  const target = chroma420Target(25, 9);
  expect(Array.from({ length: target.length / 3 }, (_, i) => target[3 * i]! + target[3 * i + 2]!))
    .toEqual(Array.from({ length: 25 * 9 }, () => 255));
  expect(target[2]).toBe(255);
  expect(target[(8 * 25 + 4) * 3]).toBe(255);
  const patches = macbethPatchXyz();
  expect(patches).toHaveLength(24);
  expect(patches[18]![1]).toBeGreaterThan(.9);
  expect(patches[23]![1]).toBeLessThan(.05);
  expect(macbethColorChecker(13, 9)).toHaveLength(13 * 9 * 3);
  expect(macbethPatchXyz('A')[0]).not.toEqual(patches[0]);
});
