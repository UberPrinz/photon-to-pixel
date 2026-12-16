import { expect, expectTypeOf, it } from 'vitest';
import { FIGURE_IDS, LAB_IDS } from '@ptp/lab-contract';
import type {
  AnatomyBuildResult, CapabilityTier, FallbackReason, FigureId, GpuHub, GpuStats, GpuStrategy,
  IsoGlLayerOptions, LabId, LabManifest, LabState, LabStore, Locale, LogEvent, PixelJobRequest,
  PixelJobResult, PixelWorkerClient, PtpDebugApi, ReferenceShot, RenderSurface, ThemeBlock, ThemeMode,
} from '@ptp/lab-contract';

it('publishes the 30 lab IDs and seven Anatomy IDs as unique literal tuples', () => {
  expect(new Set(LAB_IDS).size).toBe(30);
  expect(new Set(FIGURE_IDS).size).toBe(7);
  expect(FIGURE_IDS).toEqual([
    'fig21-bench', 'fig31-iris', 'fig32-pdaf', 'fig33-ibis',
    'fig42-shutter', 'fig51-cmos', 'fig94-subpixel',
  ]);
  expectTypeOf<typeof LAB_IDS.length>().toEqualTypeOf<30>();
  expectTypeOf<typeof FIGURE_IDS.length>().toEqualTypeOf<7>();
  expectTypeOf<LabId>().toEqualTypeOf<typeof LAB_IDS[number]>();
  expectTypeOf<FigureId>().toEqualTypeOf<typeof FIGURE_IDS[number]>();
  expectTypeOf<'ch9.other'>().not.toExtend<LabId>();
});

it('connects manifest, controls, preset, readout and store types', () => {
  type Params = { mode: 'red' | 'blue'; enabled: boolean };
  type Readouts = { wavelength_nm: number };
  type Keys = 'title' | 'label';
  const manifest = {
    id: 'ch1.blackbody-spectrum',
    code: 'L1.1',
    chapter: 1,
    titleKey: 'title',
    summaryKey: 'label',
    engines: ['c2d'],
    params: {
      mode: { type: 'enum', labelKey: 'label', default: 'red', options: ['red', 'blue'],
        optionKeys: { red: 'label', blue: 'label' } },
      enabled: { type: 'bool', labelKey: 'label', default: true },
    },
    readouts: [{
      id: 'wavelength_nm', labelKey: 'label', unit: 'nm', format: value => value.toFixed(0),
      kernel: 'optics/blackbody#wavelength_nm',
    }],
    presets: [
      { id: 'red', labelKey: 'label', values: { mode: 'red' } },
      { id: 'blue', labelKey: 'label', values: { mode: 'blue' } },
    ],
    derive: ({ mode }) => ({ wavelength_nm: mode === 'red' ? 650 : 450 }),
    budget: { gpuBytes: 0, worker: false },
  } as const satisfies LabManifest<Params, Readouts, Keys>;
  expect(manifest.derive({ mode: 'blue', enabled: true }).wavelength_nm).toBe(450);
  expectTypeOf<ReturnType<LabStore<Params, Readouts>['get']>>().toEqualTypeOf<Readonly<Params>>();
  expectTypeOf<Omit<typeof manifest, 'engines'> & { engines: readonly ['gl'] }>()
    .not.toExtend<LabManifest<Params, Readouts, Keys>>();
});

it('types the runtime and transfer-only Worker boundaries', () => {
  expectTypeOf<Locale>().toEqualTypeOf<'zh' | 'en'>();
  expectTypeOf<ThemeMode>().toEqualTypeOf<'dark' | 'light'>();
  expectTypeOf<CapabilityTier>().toEqualTypeOf<'full' | 'lite' | 'static'>();
  expectTypeOf<'fallback'>().toExtend<LabState>();
  expectTypeOf<'WORKER_FAILED'>().toExtend<FallbackReason>();
  expectTypeOf<GpuStrategy>().toEqualTypeOf<'shared-2d' | 'dedicated-gl'>();
  expectTypeOf<ReturnType<GpuHub['acquireSurface']>>().toEqualTypeOf<RenderSurface | null>();
  expectTypeOf<Parameters<GpuHub['setTheme']>[0]>().toEqualTypeOf<ThemeBlock>();
  expectTypeOf<IsoGlLayerOptions['hub']>().toEqualTypeOf<GpuHub>();
  expectTypeOf<ReturnType<PtpDebugApi['stats']>>().toEqualTypeOf<GpuStats>();
  expectTypeOf<ReturnType<PtpDebugApi['dump']>>().toEqualTypeOf<LogEvent[]>();
  expectTypeOf<AnatomyBuildResult['svg']>().toEqualTypeOf<string>();
  expectTypeOf<ReferenceShot['whitePoint']>().toEqualTypeOf<'D65'>();
  expectTypeOf<Extract<PixelJobRequest, { t: 'job' }>['outBuffers']>()
    .toEqualTypeOf<readonly ArrayBuffer[] | undefined>();
  expectTypeOf<Extract<PixelJobResult, { t: 'done' }>['outputs'][number]['buffer']>()
    .toEqualTypeOf<ArrayBuffer>();
  expectTypeOf<SharedArrayBuffer>().not.toExtend<ArrayBuffer>();
  expectTypeOf<Parameters<PixelWorkerClient['submit']>[0]['op']>()
    .toEqualTypeOf<Extract<PixelJobRequest, { t: 'job' }>['op']>();
});
