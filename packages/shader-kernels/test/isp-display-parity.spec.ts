/// <reference lib="dom" />
import { execFile } from 'node:child_process';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { beforeAll, describe, expect, it } from 'vitest';
import { demosaic } from '../../physics/src/isp/demosaic.ts';
import { applyGainMap } from '../../physics/src/display/gainMap.ts';
import { sampleLut3d, teachingLut } from '../../physics/src/isp/lut3d.ts';
import { createSyntheticIspRaw, evaluateIspProbe, SYNTHETIC_ISP_PARAMS } from '../../physics/src/isp/ispPipeline.ts';
import { LSC_COLS, LSC_ROWS, packLscMesh } from '../../physics/src/isp/lsc.ts';
import { transposeMatrix } from '../../physics/src/isp/colorMatrix.ts';
import type { Rgb } from '../../physics/src/isp/bayer.ts';
import { shaderKernels } from '../src/index.ts';
import { expectParity } from './parity-harness.ts';

type Precision = 'float' | 'unorm8';
interface Fixture {
  kernel: string;
  expression: string;
  expected: readonly number[];
  precision: Precision;
}

const decimal = (value: number) => Number.isInteger(value) ? value.toFixed(1) : String(value);
const vec = (values: readonly number[]) => `vec${values.length}(${values.map(decimal).join(',')})`;
const unorm8 = (values: readonly number[]) => values.map(value => Math.round(Math.min(1, Math.max(0, value)) * 255) / 255);
const kernels = { ...shaderKernels.isp, ...shaderKernels.display };
const reference = (name: keyof typeof kernels, values: number[]) => {
  const value = kernels[name]!.reference(...values);
  return typeof value === 'number' ? [value] : value;
};

const fixtures: Fixture[] = [];
function fixture(kernel: string, expression: string, expected: ArrayLike<number>, precision: Precision = 'float') {
  fixtures.push({ kernel, expression, expected: precision === 'unorm8' ? unorm8(Array.from(expected)) : Array.from(expected), precision });
}

const raw = [0.14, 0.2, 0.75, 0.8, 0.71, 0.07, 0.13, 0.58, 0.8, 0.68, 0.12, 0.22, 0.81,
  0.74, 0.63, 0.12, 0.3, 0.7, 0.79, 0.62, 0.13, 0.24, 0.68, 0.77, 0.61];
const rgb = demosaic(raw, 5, 5, 'malvar');
for (const [x, y] of [[0, 0], [1, 0], [0, 1], [1, 1], [2, 2], [3, 3], [4, 4]] as const) {
  const i = 3 * (y * 5 + x);
  fixture('ptp_malvar_demosaic', `vec4(ptp_malvar_demosaic(uSource, ivec2(${x}, ${y})), 1.0)`,
    rgb.slice(i, i + 3));
}
const lut = [0, 0, 0, .95, .12, .04, .08, .88, .15, .98, .92, .1,
  .04, .1, .9, .92, .15, .88, .1, .92, .95, 1, 1, 1];
const testColors: Rgb[] = [
  [.7, .4, .2], [.7, .2, .4], [.4, .7, .2], [.2, .7, .4], [.4, .2, .7], [.2, .4, .7],
  [.5, .5, .5], [0, 0, 0], [1, 1, 1],
];
for (const color of testColors) {
  for (const method of ['tetrahedral', 'trilinear'] as const) {
    const kernel = `ptp_${method}_lut3d`;
    fixture(kernel, `vec4(${kernel}(uLut, ${vec(color)}), 1.0)`,
      sampleLut3d({ size: 2, data: Float64Array.from(lut) }, color, method));
  }
}
for (const [x, y] of [[0, 0], [1, 2], [2, 2], [4, 3]] as const) {
  fixture('ptp_bilateral_filter', `vec4(ptp_bilateral_filter(uSource, ivec2(${x}, ${y}), 2, 1.0, 0.12))`,
    reference('ptp_bilateral_filter', [5, 5, x, y, 2, 1, 0.12, ...raw]));
}
for (const x of [0, .001, .0031308, .18, .5, 1]) {
  fixture('ptp_srgb_oetf', `vec4(ptp_srgb_oetf(${decimal(x)}))`, reference('ptp_srgb_oetf', [x]), 'unorm8');
  fixture('ptp_srgb_oetf', `vec4(ptp_srgb_oetf(${decimal(x)}))`, reference('ptp_srgb_oetf', [x]));
}
for (const x of [0, .18, .5, 1, 2, 10]) {
  fixture('ptp_aces_filmic', `vec4(ptp_aces_filmic(${decimal(x)}))`, reference('ptp_aces_filmic', [x]));
}
for (const color of [[0, 0, 0], [.18, .18, .18], [10, 0, 0], [0, 0, 10], [20, .5, .2], [.3, .5, 1.2]]) {
  fixture('ptp_agx_tonemap', `vec4(ptp_agx_tonemap(${vec(color)}), 1.0)`, reference('ptp_agx_tonemap', color));
}
for (const x of [0, .015, .15, .58, .9, 1]) {
  fixture('ptp_pq_eotf', `vec4(ptp_pq_eotf(${decimal(x)}))`, reference('ptp_pq_eotf', [x]));
}
for (const color of [[0, 0, 0], [255, 255, 255], [255, 0, 0], [0, 255, 0], [0, 0, 255], [210, 160, 130]]) {
  fixture('ptp_rgb_to_ycbcr_601', `vec4(ptp_rgb_to_ycbcr_601(${vec(color)}), 1.0)`,
    reference('ptp_rgb_to_ycbcr_601', color));
}
for (const headroom of [1, 2, 2 ** 2.3, 8]) {
  const metadata = { min_stops: 0, max_stops: 2.3, gamma: 1.3, offsetBase: 1 / 64, offsetAlternate: 1 / 64,
    baseHeadroom_stops: 0, alternateHeadroom_stops: 2.3 };
  fixture('ptp_gainmap_apply',
    `vec4(ptp_gainmap_apply(0.18, 0.4, ptp_gainmap_weight(${decimal(headroom)}, vec2(0.0, 2.3)),
      vec2(0.0, 2.3), 1.3, vec2(0.015625)))`, [applyGainMap(.18, .4, headroom, metadata)]);
}

const scene = createSyntheticIspRaw(64, 48);
const teaching = teachingLut('teal-orange');
const staticPixels = [1];
const coordinates: [number, number][] = [[0, 0], [1, 0], [63, 0], [0, 47], [63, 47], [20, 15], [32, 41], [48, 41],
  ...scene.hotPixels.flatMap((i): [number, number][] => [[i % scene.w_px, Math.floor(i / scene.w_px)],
    [i % scene.w_px + 1, Math.floor(i / scene.w_px) + 1]])];
const { black_DN, white_DN, defects, wb, ccm, mesh } = SYNTHETIC_ISP_PARAMS;
const pipelineFixture = {
  w: scene.w_px, h: scene.h_px, black_DN, white_DN, wb, ccm: transposeMatrix(ccm).flat(),
  thresholds: [defects.abs, defects.rel], mesh: Array.from(packLscMesh(mesh)), meshSize: [LSC_COLS, LSC_ROWS],
  raw: Array.from({ length: scene.raw_DN.length * 2 }, (_, i) =>
    i % 2 === 0 ? scene.raw_DN[i / 2]! : Number(staticPixels.includes(Math.floor(i / 2)))),
  lut: Array.from(teaching.data), lutSize: teaching.size, coordinates,
};
const modes = [{ interpolation: 'tetrahedral', tone: 'agx' }, { interpolation: 'trilinear', tone: 'srgb' }] as const;
const expectedStages = modes.map(mode => coordinates.map(([x, y]) => {
  const probe = evaluateIspProbe(scene.raw_DN, scene.w_px, scene.h_px, x, y,
    { ...SYNTHETIC_ISP_PARAMS, defects: { ...defects, staticPixels }, lut: teaching, ...mode });
  return [[probe.black], [probe.defect], [probe.shading], [probe.balanced], probe.demosaiced, probe.color, probe.graded, probe.output];
}));

function exerciseGpu(shaderLibs: string, cases: readonly Fixture[], source: number[], lookup: number[],
  pipeline: typeof pipelineFixture, pipelineModes: typeof modes) {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 1;
  const gl = canvas.getContext('webgl2');
  if (!gl) throw new Error('WebGL2 unavailable');
  const debug = gl.getExtension('WEBGL_debug_renderer_info');
  const renderer = debug ? String(gl.getParameter(debug.UNMASKED_RENDERER_WEBGL)) : '';
  if (!/Apple|Metal/.test(renderer) || /SwiftShader/.test(renderer)) throw new Error('Unexpected renderer ' + renderer);
  if (!gl.getExtension('EXT_color_buffer_float')) throw new Error('Float framebuffer unavailable');
  gl.disable(gl.DITHER);

  const compile = (type: number, text: string) => {
    const shader = gl.createShader(type)!;
    gl.shaderSource(shader, text);
    gl.compileShader(shader);
    if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(shader) ?? 'compile');
    return shader;
  };
  const vertex = compile(gl.VERTEX_SHADER, `#version 300 es
  void main() {
    gl_Position = vec4(vec2(float((gl_VertexID << 1) & 2), float(gl_VertexID & 2)) * 2.0 - 1.0, 0.0, 1.0);
  }`);
  const framebuffer = gl.createFramebuffer();
  gl.bindFramebuffer(gl.FRAMEBUFFER, framebuffer);
  const output = gl.createTexture();
  const input = gl.createTexture();
  const lutInput = gl.createTexture();
  gl.activeTexture(gl.TEXTURE1);
  gl.bindTexture(gl.TEXTURE_2D, input);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.R32F, 5, 5, 0, gl.RED, gl.FLOAT, new Float32Array(source));
  gl.activeTexture(gl.TEXTURE2);
  gl.bindTexture(gl.TEXTURE_3D, lutInput);
  gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
  gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
  gl.texImage3D(gl.TEXTURE_3D, 0, gl.RGB32F, 2, 2, 2, 0, gl.RGB, gl.FLOAT, new Float32Array(lookup));

  gl.activeTexture(gl.TEXTURE0);
  gl.bindTexture(gl.TEXTURE_2D, output);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
  gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, output, 0);
  gl.viewport(0, 0, 1, 1);

  const samples = cases.map(({ kernel, expression, precision, expected }) => {
    try {
      const fragment = compile(gl.FRAGMENT_SHADER, `#version 300 es
      precision highp float;
      precision highp int;
      uniform highp sampler2D uSource;
      uniform highp sampler3D uLut;
      out vec4 outColor;
      ${shaderLibs}
      void main() { outColor = ${expression}; }`);
      const program = gl.createProgram()!;
      gl.attachShader(program, vertex);
      gl.attachShader(program, fragment);
      gl.linkProgram(program);
      if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(program) ?? 'link');
      gl.useProgram(program);
      gl.uniform1i(gl.getUniformLocation(program, 'uSource'), 1);
      gl.uniform1i(gl.getUniformLocation(program, 'uLut'), 2);

      const float = precision === 'float';
      const result = float ? new Float32Array(4) : new Uint8Array(4);
      const type = float ? gl.FLOAT : gl.UNSIGNED_BYTE;
      gl.texImage2D(gl.TEXTURE_2D, 0, float ? gl.RGBA32F : gl.RGBA8, 1, 1, 0, gl.RGBA, type, null);
      if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE) throw new Error('Framebuffer incomplete');
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      gl.readPixels(0, 0, 1, 1, gl.RGBA, type, result);
      const error = gl.getError();
      if (error !== gl.NO_ERROR) throw new Error('GL error ' + error);
      gl.deleteProgram(program);
      gl.deleteShader(fragment);
      return Array.from(result.slice(0, expected.length), value => float ? value : value / 255);
    } catch (error) {
      throw new Error(kernel + ' ' + expression + ': ' + String(error));
    }
  });
  const { w, h } = pipeline;
  const create2d = (unit: number, internalFormat: number, format: number, width: number, height: number, data: number[] | null) => {
    gl.activeTexture(gl.TEXTURE0 + unit);
    const texture = gl.createTexture()!;
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    gl.texImage2D(gl.TEXTURE_2D, 0, internalFormat, width, height, 0, format, gl.FLOAT, data ? new Float32Array(data) : null);
    return texture;
  };
  const rawTexture = create2d(1, gl.RG32F, gl.RG, w, h, pipeline.raw);
  const pingPong = [create2d(1, gl.RGBA32F, gl.RGBA, w, h, null), create2d(1, gl.RGBA32F, gl.RGBA, w, h, null)];
  create2d(3, gl.RGBA32F, gl.RGBA, pipeline.meshSize[0]!, pipeline.meshSize[1]!, pipeline.mesh);
  gl.activeTexture(gl.TEXTURE2);
  gl.texImage3D(gl.TEXTURE_3D, 0, gl.RGB32F, pipeline.lutSize, pipeline.lutSize, pipeline.lutSize, 0,
    gl.RGB, gl.FLOAT, new Float32Array(pipeline.lut));
  const fragment = compile(gl.FRAGMENT_SHADER, `#version 300 es
    precision highp float;
    precision highp int;
    uniform highp sampler2D uSource, uMesh;
    uniform highp sampler3D uLut;
    uniform int uStage;
    uniform bool uTrilinear, uAgx;
    uniform vec4 uBlack;
    uniform float uWhite;
    uniform vec2 uDpc;
    uniform vec3 uWb;
    uniform mat3 uCcm;
    out vec4 outColor;
    ${shaderLibs}
    void main() {
      outColor = ptp_isp_stage(uStage, ivec2(gl_FragCoord.xy), uSource, uMesh, uLut,
        uBlack, uWhite, uDpc, true, uWb, uCcm, uTrilinear, uAgx);
    }`);
  const stageProgram = gl.createProgram()!;
  gl.attachShader(stageProgram, vertex);
  gl.attachShader(stageProgram, fragment);
  gl.linkProgram(stageProgram);
  if (!gl.getProgramParameter(stageProgram, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(stageProgram) ?? 'ISP link');
  gl.useProgram(stageProgram);
  const uniform = (name: string) => gl.getUniformLocation(stageProgram, name);
  gl.uniform1i(uniform('uSource'), 1);
  gl.uniform1i(uniform('uLut'), 2);
  gl.uniform1i(uniform('uMesh'), 3);
  gl.uniform4fv(uniform('uBlack'), [...pipeline.black_DN]);
  gl.uniform1f(uniform('uWhite'), pipeline.white_DN);
  gl.uniform2fv(uniform('uDpc'), pipeline.thresholds);
  gl.uniform3fv(uniform('uWb'), [...pipeline.wb]);
  gl.uniformMatrix3fv(uniform('uCcm'), false, pipeline.ccm);
  gl.activeTexture(gl.TEXTURE1);
  gl.viewport(0, 0, w, h);
  const stages = pipelineModes.map(({ interpolation, tone }) => {
    gl.uniform1i(uniform('uTrilinear'), Number(interpolation === 'trilinear'));
    gl.uniform1i(uniform('uAgx'), Number(tone === 'agx'));
    let previous = rawTexture;
    return Array.from({ length: 8 }, (_, i) => {
      const target = pingPong[i % 2]!;
      gl.bindTexture(gl.TEXTURE_2D, previous);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, target, 0);
      if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE) throw new Error('ISP framebuffer incomplete');
      gl.uniform1i(uniform('uStage'), i + 1);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      const pixels = pipeline.coordinates.map(([x, y]) => {
        const pixel = new Float32Array(4);
        gl.readPixels(x, y, 1, 1, gl.RGBA, gl.FLOAT, pixel);
        return Array.from(pixel.slice(0, i < 4 ? 1 : 3));
      });
      const error = gl.getError();
      if (error !== gl.NO_ERROR) throw new Error('ISP GL error ' + error + ' at stage ' + (i + 1));
      previous = target;
      return pixels;
    });
  });
  return { renderer, samples, stages };
}

describe.skipIf(process.platform !== 'darwin')('Ch.6–9 Metal GPU shader parity', () => {
  let samples: number[][];
  let renderer: string;
  let stages: number[][][][];

  beforeAll(async () => {
    const dir = await mkdtemp(join(tmpdir(), 'ptp-metal-parity-'));
    try {
      const path = join(dir, 'parity.html');
      const glsl = Object.values(kernels).map(kernel => kernel?.glsl ?? '').join('\n');
      await writeFile(path, '<!doctype html><meta charset="UTF-8"><pre id="result"></pre><script src="parity.js"></script>');
      await writeFile(join(dir, 'parity.js'), `
        const result = document.getElementById('result');
        try {
          const run = (${exerciseGpu.toString()});
          result.textContent = JSON.stringify(run(${JSON.stringify(glsl)}, ${JSON.stringify(fixtures)},
            ${JSON.stringify(raw)}, ${JSON.stringify(lut)}, ${JSON.stringify(pipelineFixture)}, ${JSON.stringify(modes)}));
        } catch (error) { result.textContent = JSON.stringify({ error: String(error) }); }
      `);
      const chrome = process.env.CHROME_PATH ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
      const { stdout } = await promisify(execFile)(chrome, ['--headless=new', '--use-gl=angle', '--use-angle=metal',
        '--ignore-gpu-blocklist', '--no-first-run', '--no-default-browser-check', '--disable-background-networking',
        '--user-data-dir=' + join(dir, 'profile'), '--dump-dom', 'file://' + path], { timeout: 25000, maxBuffer: 512 * 1024 });
      const payload = stdout.match(/<pre id="result">([\s\S]*?)<\/pre>/)?.[1];
      if (!payload) throw new Error('Missing Chrome parity output');
      const result = JSON.parse(payload.replaceAll('&lt;', '<').replaceAll('&gt;', '>').replaceAll('&amp;', '&'));
      if (result.error) throw new Error(result.error);
      ({ samples, renderer, stages } = result);
    } finally {
      await rm(dir, { recursive: true, force: true, maxRetries: 3 });
    }
  }, 30000);

  it('executes shaders on the Metal renderer', () => {
    expect(renderer).toMatch(/Apple|Metal/);
    expect(renderer).not.toMatch(/SwiftShader/);
  });

  for (const [i, { kernel, expression, expected, precision }] of fixtures.entries()) {
    it(`${kernel} · ${precision} · ${expression}`, () => expectParity(samples[i]!, expected, precision));
  }
  for (const [mode, { interpolation, tone }] of modes.entries()) {
    for (const [p, [x, y]] of coordinates.entries()) {
      it(`matches all 8 ISP stages for ${interpolation}/${tone} at (${x}, ${y})`, () => {
        for (const [i, expected] of expectedStages[mode]![p]!.entries()) {
          try {
            expectParity(stages[mode]![i]![p]!, expected, 'float');
          } catch (error) {
            throw new Error(`Stage ${i + 1}: GPU ${stages[mode]![i]![p]} vs CPU ${expected}`, { cause: error });
          }
        }
      });
    }
  }
});
