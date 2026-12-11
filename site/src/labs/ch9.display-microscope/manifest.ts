import type { LabManifest } from '@ptp/lab-contract';
import { display } from '@ptp/physics';
import type { I18nKey } from '../../i18n/zh';

export type PanelKind = 'lcd' | 'oled';
export type DitherMode = 'none-8bit' | 'bluenoise-8bit' | '10bit';

export interface DisplayMicroscopeParams {
  panel: PanelKind;
  dither: DitherMode;
  zoom_x: number;
  pwmHz: number;
  brightness_pct: number;
}

export interface DisplayMicroscopeReadouts {
  blackFloor_nits: number;
  contrastRatio: number;
  effResolution_pct: number;
  pwmDuty_pct: number;
}

export const manifest: LabManifest<DisplayMicroscopeParams, DisplayMicroscopeReadouts, I18nKey> = {
  id: 'ch9.display-microscope',
  code: 'L9.4',
  chapter: 9,
  titleKey: 'lab.ch9.display.title',
  summaryKey: 'lab.ch9.display.summary',
  engines: ['gl', 'iso'],
  posters: {
    dark: 'posters/ch9.display-microscope-dark.avif',
    light: 'posters/ch9.display-microscope-light.avif',
  },
  params: {
    panel: {
      type: 'enum',
      labelKey: 'lab.ch9.display.param.panel',
      default: 'oled',
      options: ['lcd', 'oled'],
      optionKeys: {
        lcd: 'lab.ch9.display.panel.lcd',
        oled: 'lab.ch9.display.panel.oled',
      },
    },
    dither: {
      type: 'enum',
      labelKey: 'lab.ch9.display.param.dither',
      default: 'bluenoise-8bit',
      options: ['none-8bit', 'bluenoise-8bit', '10bit'],
      optionKeys: {
        'none-8bit': 'lab.ch9.display.dither.none',
        'bluenoise-8bit': 'lab.ch9.display.dither.blue',
        '10bit': 'lab.ch9.display.dither.bit10',
      },
    },
    zoom_x: {
      type: 'number',
      labelKey: 'lab.ch9.display.param.zoom',
      default: 24,
      min: 4,
      max: 40,
      step: 2,
      unit: 'x',
      detents: [8, 24, 40],
    },
    pwmHz: {
      type: 'number',
      labelKey: 'lab.ch9.display.param.pwm',
      default: 480,
      min: 240,
      max: 2400,
      step: 120,
      unit: 'none',
      detents: [240, 480, 1920],
    },
    brightness_pct: {
      type: 'number',
      labelKey: 'lab.ch9.display.param.bright',
      default: 45,
      min: 10,
      max: 100,
      step: 5,
      unit: 'pct',
    },
  },
  readouts: [
    {
      id: 'blackFloor_nits',
      labelKey: 'lab.ch9.display.readout.black',
      unit: 'cd/m2',
      format: (v) => (v < 0.001 ? '< 0.0005 nits' : `${v.toFixed(3)} nits`),
      kernel: 'display/displaySubpixel#lcdEmission_nits',
      cites: ['itu-bt2020-2015'],
    },
    {
      id: 'contrastRatio',
      labelKey: 'lab.ch9.display.readout.contrast',
      unit: 'none',
      format: (v) => (v > 500000 ? '∞ (>1M:1)' : `${Math.round(v)}:1`),
      kernel: 'display/displaySubpixel#nativeContrast',
      cites: ['itu-bt2020-2015'],
    },
    {
      id: 'effResolution_pct',
      labelKey: 'lab.ch9.display.readout.effPpi',
      unit: 'pct',
      format: (v) => `${v.toFixed(1)}%`,
      kernel: 'display/displaySubpixel#subpixelLayout',
      cites: ['barten-1999-csf'],
    },
    {
      id: 'pwmDuty_pct',
      labelKey: 'lab.ch9.display.readout.duty',
      unit: 'pct',
      format: (v) => `${v.toFixed(0)}%`,
      kernel: 'display/displaySubpixel#pwmGate',
      cites: ['ulichney-1993-bluenoise'],
    },
  ],
  presets: [
    {
      id: 'lcd-leak',
      labelKey: 'lab.ch9.display.preset.lcd',
      values: { panel: 'lcd', dither: 'none-8bit', zoom_x: 32, pwmHz: 2400, brightness_pct: 60 },
    },
    {
      id: 'oled-pentile',
      labelKey: 'lab.ch9.display.preset.oled',
      values: { panel: 'oled', dither: '10bit', zoom_x: 36, pwmHz: 480, brightness_pct: 40 },
    },
    {
      id: 'bluenoise-sky',
      labelKey: 'lab.ch9.display.preset.dither',
      values: { panel: 'oled', dither: 'bluenoise-8bit', zoom_x: 10, pwmHz: 1920, brightness_pct: 65 },
    },
  ],
  derive(params) {
    const peak = 500 * (params.brightness_pct / 100);
    if (params.panel === 'lcd') {
      const black = display.lcdEmission_nits([0, 0, 0], peak, 1 / 1000)[0];
      const white = display.lcdEmission_nits([1, 1, 1], peak, 1 / 1000)[0];
      return {
        blackFloor_nits: black,
        contrastRatio: display.nativeContrast(white, black),
        effResolution_pct: 100.0,
        pwmDuty_pct: 100, // DC backlight dimming
      };
    }
    const black = display.oledEmission_nits([0, 0, 0], 1000, params.brightness_pct / 100)[0];
    const subs = display.subpixelLayout('pentile-diamond', 0, 0);
    // PenTile diamond shares R & B across adjacent pixels -> sqrt(2/3) ~ 81.6% effective chromatic resolution
    const effResolution_pct = subs.length === 2 ? Math.sqrt(2 / 3) * 100 : 100;
    return {
      blackFloor_nits: black,
      contrastRatio: 1_000_000,
      effResolution_pct,
      pwmDuty_pct: params.brightness_pct,
    };
  },
  budget: {
    gpuBytes: 2 << 20,
    worker: false,
  },
};
