import type {
  Chapter,
  LabEngine,
  LabId,
  LabPosters,
  LabView,
  ParamSpec,
  ParamValue,
  PresetDef,
  ReadoutItem,
} from '@ptp/lab-contract';
import type { I18nKey } from '../i18n/zh';

export interface AnyLabManifest {
  readonly id: LabId;
  readonly code: `L${number}.${number}`;
  readonly chapter: Chapter;
  readonly titleKey: I18nKey;
  readonly summaryKey: I18nKey;
  readonly engines: readonly LabEngine[];
  readonly posters?: LabPosters;
  readonly params: Record<string, ParamSpec<ParamValue, I18nKey>>;
  readonly readouts: readonly ReadoutItem<Record<string, unknown>, I18nKey>[];
  readonly presets: readonly (PresetDef<Record<string, ParamValue>, I18nKey> | undefined)[];
  derive(params: Readonly<Record<string, ParamValue>>): Record<string, unknown>;
  readonly budget: { gpuBytes: number; worker: boolean; previewScale?: number };
}

export interface LabModule {
  manifest: AnyLabManifest;
  createView: () => LabView<Record<string, ParamValue>, Record<string, unknown>, I18nKey>;
}

/**
 * Lazy client-only dynamic import map so offscreen labs are never loaded on initial paint.
 */
export const LAB_LOADERS: Partial<Record<LabId, () => Promise<LabModule>>> = {
  'ch2.airy-mtf': async () => {
    const [m, v] = await Promise.all([
      import('./ch2.airy-mtf/manifest'),
      import('./ch2.airy-mtf/view'),
    ]);
    return {
      manifest: m.manifest as unknown as AnyLabManifest,
      createView: v.createView as unknown as LabModule['createView'],
    };
  },
};
