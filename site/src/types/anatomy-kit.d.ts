declare module '../../../vendor/anatomy-kit/kit/gl.mjs' {
  export const GLSL_ISO: string;
  export interface IsoCameraProjection {
    origin: readonly [number, number];
    scale: number;
    azimuth?: number;
    elevation?: number;
  }
  export interface IsoGlCamera {
    origin: [number, number];
    k: number;
    cam: [number, number, number, number];
  }
  export function glCamera(projection: IsoCameraProjection): IsoGlCamera;
  export function smooth(a: number, b: number, x: number): number;
  export function burst(age: number, rise: number, fall: number): number;
  export function settle(
    state: { x: number; v: number },
    target: number,
    dt: number,
    seconds: number,
    calm?: boolean,
  ): boolean;
}
