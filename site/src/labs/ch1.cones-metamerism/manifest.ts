import type { LabManifest } from '@ptp/lab-contract';
import { optics } from '@ptp/physics';
import type { I18nKey } from '../../i18n/zh';

export interface ConesParams {
  wavelength_nm: number;
  redMix: number;
  greenMix: number;
  blueMix: number;
  vision: 'photopic' | 'scotopic';
}

export interface ConesReadouts {
  coneL: number;
  coneM: number;
  coneS: number;
  deltaXy: number;
}

export function ledMixSpectrum(redMix: number, greenMix: number, blueMix: number, nm: number): number {
  const g = (center: number, sigma: number) => Math.exp(-0.5 * ((nm - center) / sigma) ** 2);
  return redMix * g(630, 12) + greenMix * g(530, 12) + blueMix * g(450, 12);
}

export function monoSpectrum(wavelength_nm: number, nm: number): number {
  return Math.exp(-0.5 * ((nm - wavelength_nm) / 5.5) ** 2);
}

export const manifest: LabManifest<ConesParams, ConesReadouts, I18nKey> = {
  id: 'ch1.cones-metamerism',
  code: 'L1.2',
  chapter: 1,
  titleKey: 'lab.ch1.cones.title',
  summaryKey: 'lab.ch1.cones.summary',
  engines: ['gl', 'c2d'],
  posters: {
    dark: 'posters/ch1.cones-metamerism-dark.avif',
    light: 'posters/ch1.cones-metamerism-light.avif',
  },
  params: {
    wavelength_nm: {
      type: 'number',
      labelKey: 'lab.ch1.cones.param.wavelength',
      default: 580,
      min: 400,
      max: 700,
      step: 2,
      unit: 'nm',
      detents: [450, 530, 580, 630],
    },
    redMix: {
      type: 'number',
      labelKey: 'lab.ch1.cones.param.red',
      default: 0.72,
      min: 0,
      max: 1,
      step: 0.01,
      unit: 'none',
    },
    greenMix: {
      type: 'number',
      labelKey: 'lab.ch1.cones.param.green',
      default: 0.56,
      min: 0,
      max: 1,
      step: 0.01,
      unit: 'none',
    },
    blueMix: {
      type: 'number',
      labelKey: 'lab.ch1.cones.param.blue',
      default: 0.0,
      min: 0,
      max: 1,
      step: 0.01,
      unit: 'none',
    },
    vision: {
      type: 'enum',
      labelKey: 'lab.ch1.cones.param.vision',
      default: 'photopic',
      options: ['photopic', 'scotopic'],
      optionKeys: {
        photopic: 'lab.ch1.cones.vision.photopic',
        scotopic: 'lab.ch1.cones.vision.scotopic',
      },
    },
  },
  readouts: [
    {
      id: 'coneL',
      labelKey: 'lab.ch1.cones.readout.l',
      unit: 'pct',
      format: (v) => `${(v * 100).toFixed(1)}%`,
      kernel: 'optics/hvsColorimetry#spectrumToLms',
      cites: ['stockman-sharpe-2000'],
    },
    {
      id: 'coneM',
      labelKey: 'lab.ch1.cones.readout.m',
      unit: 'pct',
      format: (v) => `${(v * 100).toFixed(1)}%`,
      kernel: 'optics/hvsColorimetry#spectrumToLms',
      cites: ['stockman-sharpe-2000'],
    },
    {
      id: 'coneS',
      labelKey: 'lab.ch1.cones.readout.s',
      unit: 'pct',
      format: (v) => `${(v * 100).toFixed(1)}%`,
      kernel: 'optics/hvsColorimetry#spectrumToLms',
      cites: ['stockman-sharpe-2000'],
    },
    {
      id: 'deltaXy',
      labelKey: 'lab.ch1.cones.readout.delta',
      unit: 'none',
      format: (v) => v.toFixed(4),
      kernel: 'optics/hvsColorimetry#xyzToXy',
      cites: ['cie-11664-1'],
    },
  ],
  presets: [
    {
      id: 'yellow-metamer',
      labelKey: 'lab.ch1.cones.preset.yellow',
      values: { wavelength_nm: 580, redMix: 0.72, greenMix: 0.56, blueMix: 0.0, vision: 'photopic' },
    },
    {
      id: 'purple-line',
      labelKey: 'lab.ch1.cones.preset.purple',
      values: { wavelength_nm: 450, redMix: 0.78, greenMix: 0.0, blueMix: 0.85, vision: 'photopic' },
    },
    {
      id: 'purkinje-night',
      labelKey: 'lab.ch1.cones.preset.purkinje',
      values: { wavelength_nm: 506, redMix: 0.25, greenMix: 0.45, blueMix: 0.88, vision: 'scotopic' },
    },
  ],
  derive(params) {
    const mixLms = optics.spectrumToLms((nm) => ledMixSpectrum(params.redMix, params.greenMix, params.blueMix, nm));
    const maxLms = Math.max(1e-6, mixLms[0], mixLms[1], mixLms[2]);
    const monoXy = optics.xyzToXy(optics.spectrumToXyz((nm) => monoSpectrum(params.wavelength_nm, nm)));
    const mixXy = optics.xyzToXy(optics.spectrumToXyz((nm) => ledMixSpectrum(params.redMix, params.greenMix, params.blueMix, nm)));
    const deltaXy = Math.hypot(monoXy[0] - mixXy[0], monoXy[1] - mixXy[1]);
    return {
      coneL: mixLms[0] / maxLms,
      coneM: mixLms[1] / maxLms,
      coneS: mixLms[2] / maxLms,
      deltaXy,
    };
  },
  budget: {
    gpuBytes: 4 << 20,
    worker: false,
  },
};
