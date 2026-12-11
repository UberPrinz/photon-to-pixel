export interface ReferenceShot {
  readonly lens: 'double-gauss';
  readonly focalLength_mm: number;
  readonly fNumber: number;
  readonly sensorWidth_mm: number;
  readonly sensorHeight_mm: number;
  readonly pixelPitch_um: number;
  readonly bitDepth: number;
  readonly whitePoint: 'D65';
  readonly wbK: number;
  readonly iso: number;
  readonly shutter_s: number;
  readonly colorSpace: 'sRGB';
}

export type ReferenceShotOverrides = Partial<Pick<ReferenceShot, 'fNumber' | 'shutter_s' | 'iso' | 'wbK'>>;
