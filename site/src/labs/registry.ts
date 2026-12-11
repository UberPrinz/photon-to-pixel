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
import { LOADERS_M2 } from './registry-m2';
import { LOADERS_M3 } from './registry-m3';
import { LOADERS_M4 } from './registry-m4';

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
 * Merged from M2/M3/M4 batch modules for conflict-free parallel chapter delivery.
 */
export const LAB_LOADERS: Partial<Record<LabId, () => Promise<LabModule>>> = {
  ...LOADERS_M2,
  ...LOADERS_M3,
  ...LOADERS_M4,
};
