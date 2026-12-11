export const LAB_IDS = Object.freeze([
  'ch1.blackbody-spectrum',
  'ch1.cones-metamerism',
  'ch2.pinhole-lens',
  'ch2.raytrace-double-gauss',
  'ch2.seidel-workshop',
  'ch2.coating-ghost',
  'ch2.airy-mtf',
  'ch3.iris-bokeh',
  'ch3.pdaf-cdaf',
  'ch3.ibis-stage',
  'ch4.metering-equivalence',
  'ch4.focal-plane-shutter',
  'ch4.rolling-global',
  'ch5.pixel-stack-cds',
  'ch5.dcg-ptc',
  'ch6.black-level',
  'ch6.raw-frontend',
  'ch6.anscombe',
  'ch7.awb-magenta',
  'ch7.demosaic-arena',
  'ch7.ccm-noise',
  'ch7.lut-isp-pipeline',
  'ch8.hdrplus-merge',
  'ch8.bilateral-usm',
  'ch8.gamma-bits',
  'ch8.tmo-arena',
  'ch9.ycbcr-subsampling',
  'ch9.dct-jpeg',
  'ch9.gainmap-hdr',
  'ch9.display-microscope',
] as const);
export type LabId = typeof LAB_IDS[number];

export const FIGURE_IDS = Object.freeze([
  'fig21-bench', 'fig31-iris', 'fig32-pdaf', 'fig33-ibis',
  'fig42-shutter', 'fig51-cmos', 'fig94-subpixel',
] as const);
export type FigureId = typeof FIGURE_IDS[number];
