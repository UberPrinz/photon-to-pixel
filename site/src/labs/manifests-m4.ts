import type { LabId } from '@ptp/lab-contract';
import type { AnyLabManifest } from './registry';
import { manifest as ch7Awb } from './ch7.awb-magenta/manifest';
import { manifest as ch7Demosaic } from './ch7.demosaic-arena/manifest';
import { manifest as ch7Ccm } from './ch7.ccm-noise/manifest';
import { manifest as ch7LutIsp } from './ch7.lut-isp-pipeline/manifest';
import { manifest as ch8HdrPlus } from './ch8.hdrplus-merge/manifest';
import { manifest as ch8Bilateral } from './ch8.bilateral-usm/manifest';
import { manifest as ch8Gamma } from './ch8.gamma-bits/manifest';
import { manifest as ch8Tmo } from './ch8.tmo-arena/manifest';
import { manifest as ch9Ycbcr } from './ch9.ycbcr-subsampling/manifest';
import { manifest as ch9Dct } from './ch9.dct-jpeg/manifest';
import { manifest as ch9GainMap } from './ch9.gainmap-hdr/manifest';
import { manifest as ch9Display } from './ch9.display-microscope/manifest';

/** M4 batch manifests (Ch.7–Ch.9: 12 physics-driven labs). */
export const MANIFESTS_M4: Partial<Record<LabId, AnyLabManifest>> = {
  'ch7.awb-magenta': ch7Awb as unknown as AnyLabManifest,
  'ch7.demosaic-arena': ch7Demosaic as unknown as AnyLabManifest,
  'ch7.ccm-noise': ch7Ccm as unknown as AnyLabManifest,
  'ch7.lut-isp-pipeline': ch7LutIsp as unknown as AnyLabManifest,
  'ch8.hdrplus-merge': ch8HdrPlus as unknown as AnyLabManifest,
  'ch8.bilateral-usm': ch8Bilateral as unknown as AnyLabManifest,
  'ch8.gamma-bits': ch8Gamma as unknown as AnyLabManifest,
  'ch8.tmo-arena': ch8Tmo as unknown as AnyLabManifest,
  'ch9.ycbcr-subsampling': ch9Ycbcr as unknown as AnyLabManifest,
  'ch9.dct-jpeg': ch9Dct as unknown as AnyLabManifest,
  'ch9.gainmap-hdr': ch9GainMap as unknown as AnyLabManifest,
  'ch9.display-microscope': ch9Display as unknown as AnyLabManifest,
};
