import type { IsoGlLayerOptions, ProgramHandle, RenderSurface } from '@ptp/lab-contract';
import { glCamera } from '../../../vendor/anatomy-kit/kit/gl.mjs';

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

export { glCamera };

export interface CreateIsoGlLayerParams extends IsoGlLayerOptions {
  programKey: string;
  fragment: string;
  view: readonly [number, number];
  camera: IsoGlCamera;
  uniforms?: readonly string[];
  fixed?: Record<string, number | readonly number[]>;
}

export interface IsoGlLayerHandle {
  readonly surface: RenderSurface;
  readonly program: ProgramHandle;
  draw(values?: Record<string, number | readonly number[]>, time?: number): boolean;
  resize(cssW: number, cssH: number): void;
  clear(): void;
}

const FULLSCREEN_VS = `
layout(location = 0) in vec2 aPos;
void main() {
  gl_Position = vec4(aPos, 0.0, 1.0);
}
`;

function applyUniform(
  gl: WebGL2RenderingContext,
  loc: WebGLUniformLocation | null,
  value: number | readonly number[],
): void {
  if (!loc) return;
  if (typeof value === 'number') {
    gl.uniform1f(loc, value);
    return;
  }
  if (value.length === 1) gl.uniform1f(loc, value[0]!);
  else if (value.length === 2) gl.uniform2f(loc, value[0]!, value[1]!);
  else if (value.length === 3) gl.uniform3f(loc, value[0]!, value[1]!, value[2]!);
  else if (value.length === 4) gl.uniform4f(loc, value[0]!, value[1]!, value[2]!, value[3]!);
  else gl.uniform1fv(loc, value instanceof Float32Array ? value : new Float32Array(value));
}

/**
 * Anatomy GLSL_ISO adapter backed by GpuHub (Strategy B shared-2d / Strategy C fallback).
 * Strictly avoids vendor/anatomy-kit/kit/gl.mjs native glLayer (which spawns WebGL1 contexts).
 */
export function createIsoGlLayer(params: CreateIsoGlLayerParams): IsoGlLayerHandle | null {
  const surface = params.hub.acquireSurface({
    labId: params.labId,
    canvas: params.canvas,
    blend: params.blend,
    ...(params.maxDpr !== undefined ? { maxDpr: params.maxDpr } : {}),
  });
  if (!surface) return null;

  params.canvas.setAttribute('data-blend', params.blend);

  const program = params.hub.program(params.programKey, {
    vs: FULLSCREEN_VS,
    fs: params.fragment,
    libs: ['iso', 'ink'],
  });

  const gl = surface.gl;
  const locMap = new Map<string, WebGLUniformLocation | null>();
  const names = [
    'uCanvas', 'uView', 'uOrigin', 'uK', 'uCam', 'uTime',
    ...(params.uniforms ?? []),
    ...Object.keys(params.fixed ?? {}),
  ];
  let boundProgram: ProgramHandle = program;
  const refreshLocations = (prog: ProgramHandle) => {
    boundProgram = prog;
    locMap.clear();
    for (const name of names) {
      locMap.set(name, gl.getUniformLocation(prog, name));
    }
  };
  refreshLocations(program);

  return {
    surface,
    get program() { return boundProgram; },
    resize(cssW: number, cssH: number) {
      surface.resize(cssW, cssH);
    },
    draw(values = {}, time = 0): boolean {
      if (!surface.begin()) return false;
      const activeProg = params.hub.program(params.programKey, {
        vs: FULLSCREEN_VS,
        fs: params.fragment,
        libs: ['iso', 'ink'],
      });
      if (activeProg !== boundProgram) {
        refreshLocations(activeProg);
      }
      gl.useProgram(activeProg);
      applyUniform(gl, locMap.get('uCanvas') ?? null, [surface.width, surface.height]);
      applyUniform(gl, locMap.get('uView') ?? null, params.view);
      applyUniform(gl, locMap.get('uOrigin') ?? null, params.camera.origin);
      applyUniform(gl, locMap.get('uK') ?? null, params.camera.k);
      applyUniform(gl, locMap.get('uCam') ?? null, params.camera.cam);
      applyUniform(gl, locMap.get('uTime') ?? null, time);

      if (params.fixed) {
        for (const [k, v] of Object.entries(params.fixed)) {
          applyUniform(gl, locMap.get(k) ?? null, v);
        }
      }
      for (const [k, v] of Object.entries(values)) {
        applyUniform(gl, locMap.get(k) ?? null, v);
      }

      gl.drawArrays(gl.TRIANGLES, 0, 3);
      surface.end();
      return true;
    },
    clear() {
      const ctx2d = params.canvas.getContext('2d');
      if (ctx2d) {
        ctx2d.clearRect(0, 0, params.canvas.width, params.canvas.height);
      } else if (surface.begin()) {
        surface.end();
      }
    },
  };
}
