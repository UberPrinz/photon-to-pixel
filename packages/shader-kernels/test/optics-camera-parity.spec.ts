import { execFile } from 'node:child_process';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { promisify } from 'node:util';
import { beforeAll, expect, it } from 'vitest';
import { buildAiryLut1D } from '../../physics/src/optics/diffractionMtf.ts';
import { buildSeidelPsfGrid } from '../../physics/src/optics/seidel.ts';
import { shaderKernels } from '../src/index.ts';
import type { ShaderKernelSpec } from '../src/spec.ts';
import { expectParity } from './parity-harness.ts';

interface Sample {
  readonly args: readonly number[];
  readonly precision: 'unorm8' | 'float';
}

const floatSamples = (...args: number[][]): Sample[] => args.map(values => ({ args: values, precision: 'float' }));
const byteSamples = (...args: number[][]): Sample[] => args.map(values => ({ args: values, precision: 'unorm8' }));
const airyLut = buildAiryLut1D(256, 32);
const seidelGrid = buildSeidelPsfGrid({ spherical_um: 0.6, coma_um: 0.36, astigmatism_um: -0.2,
  fieldCurvature_um: 0, distortion_um: 0, chromaShift: 0.08 }, 32);

const cases: Record<string, Sample[]> = {
  ptp_wavelength_to_xyz_wyman: floatSamples(...[380, 442, 487, 530.9, 550, 568.8, 599.8, 650, 780].map(nm => [nm])),
  ptp_airy_intensity: [...floatSamples(...[0, .2, 1, 2, 5, 7.99, 8, 15, 32, 100].map(x => [x])), ...byteSamples([3.83170597], [7.01558667])],
  ptp_airy_lut: floatSamples(...[0, 0.2, -2, 3.83170597, 7.2, 15, 32, 33].map(x => [x, 32])),
  ptp_seidel_psf_lut: floatSamples([0, 0, 4], [.24, -.37, 4], [-.75, .13, 4], [1.5, .63, 4], [4, 0, 4], [4.01, 0, 4]),
  ptp_circular_mtf: [...floatSamples([0], [.2], [.5], [.8], [.95], [1], [1.2]), ...byteSamples([.99995])],
  ptp_fresnel_dielectric: [...floatSamples([0, 1, 1.5168], [45, 1, 1.5168], [50, 1.5168, 1], [65, 1, 1]),
    ...byteSamples([56.603826, 1, 1.5168], [85, 1, 1.5168])],
  ptp_natural_vignetting: floatSamples([0], [10], [23.36], [42], [75]),
  ptp_seidel_opd: floatSamples([0, 0, 0, 1, 1, 1, 1, 1], [.3, .4, .6, 1, 0, 0, 0, 0],
    [-.3, .4, .6, 0, 1, 0, 0, 0], [.3, .4, .6, 0, 0, 1, 0, 0], [.3, .4, .6, 0, 0, 0, 1, 0],
    [-.3, .4, .6, 0, 0, 0, 0, 1], [.5, -.25, .5, .4, -.1, .3, .2, -.2]),
  ptp_silicon_transmission: floatSamples([0, 3], [25500, 0], [25500, 3], [6390, 3], [2790, 3], [6390, 15]),
  ptp_defocus_circle: floatSamples([50, 2.8, 3000, 3000], [50, 2.8, 3000, 2000], [50, 2.8, 3000, 5000]),
  ptp_sinusoidal_flicker: floatSamples([0, 0, 100, .8, .2], [.003, .001, 100, .8, -.2], [.003, .01, 100, 1, 0]),
  ptp_efcs_ray_transmission: floatSamples([1.7, 3, -.4], [.2, 3, -.4], [1.7, 3, 0], [1.7, 3, .4]),
  ptp_hash_shot_read_noise: floatSamples([0, 0, 19], [0, 1.3, 38], [1, 0, 13], [2.5, 1.2, 55],
    [16, .7, 82], [50, 1.3, 99], [500, 2, 65535], [1900, 5, 4294967295]),
};

function glslNumber(value: number): string {
  const literal = value.toString();
  return literal.includes('.') || /e/i.test(literal) ? literal : literal + '.0';
}

const kernels = Object.values({ ...shaderKernels.optics, ...shaderKernels.camera })
  .filter((kernel): kernel is ShaderKernelSpec => kernel !== undefined);

const rows = kernels.flatMap(kernel => cases[kernel.id]!.map(sample => {
  const texture = kernel.id === 'ptp_airy_lut' ? airyLut : kernel.id === 'ptp_seidel_psf_lut' ? seidelGrid : [];
  const reference = kernel.reference(...sample.args, ...texture);
  const args = sample.args.map((value, i) => kernel.id === 'ptp_hash_shot_read_noise' && i === 2
    ? `${value}u` : glslNumber(value));
  const invocation = kernel.id === 'ptp_airy_lut' ? `ptp_airy_lut(airyTex, ${args.join(', ')})`
    : kernel.id === 'ptp_seidel_psf_lut' ? `ptp_seidel_psf_lut(seidelTex, vec2(${args[0]}, ${args[1]}), ${args[2]})`
      : `${kernel.id}(${args.join(', ')})`;
  const expr = Array.isArray(reference) ? `vec4(${invocation}, 1.0)` : `vec4(${invocation}, 0.0, 0.0, 1.0)`;
  return { kernel, expr, reference: typeof reference === 'number' ? [reference] : reference, precision: sample.precision };
}));
const fragment = `#version 300 es
precision highp float;
precision highp int;
uniform int row;
uniform highp sampler2D airyTex;
uniform highp sampler2D seidelTex;
out vec4 pixel;
${kernels.map(kernel => kernel.glsl).join('\n')}
void main() {
  switch (row) {
    ${rows.map(({ expr }, i) => `case ${i}: pixel = ${expr}; break;`).join('\n    ')}
    default: pixel = vec4(0.0);
  }
}
`;

let result: { renderer: string; values: number[][] };

beforeAll(async () => {
  const dir = await mkdtemp(join(tmpdir(), 'ptp-kernel-gl-'));
  const html = join(dir, 'index.html');
  const chrome = process.env.PTP_CHROME_BINARY ?? (process.platform === 'darwin'
    ? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome' : 'google-chrome');
  try {
    await writeFile(html, `<!doctype html><body><pre id="result"></pre><script>
try {
  const gl = document.createElement('canvas').getContext('webgl2');
  if (!gl) throw Error('WebGL2 unavailable');
  const info = gl.getExtension('WEBGL_debug_renderer_info');
  const renderer = info && gl.getParameter(info.UNMASKED_RENDERER_WEBGL);
  if (!renderer || !/Apple|Metal/i.test(renderer) || /SwiftShader/i.test(renderer)) throw Error('Renderer '+renderer);
  if (!gl.getExtension('EXT_color_buffer_float')) throw Error('Float framebuffer unavailable');
  function shader(type, source) {
    const s = gl.createShader(type);
    gl.shaderSource(s, source);
    gl.compileShader(s);
    if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw Error(gl.getShaderInfoLog(s));
    return s;
  }
  const program = gl.createProgram();
  gl.attachShader(program, shader(gl.VERTEX_SHADER, ${JSON.stringify(`#version 300 es
  void main() {
    vec2 p = vec2(float((gl_VertexID << 1) & 2), float(gl_VertexID & 2));
    gl_Position = vec4(2.0 * p - 1.0, 0.0, 1.0);
  }`)}));
  gl.attachShader(program, shader(gl.FRAGMENT_SHADER, ${JSON.stringify(fragment)}));
  gl.linkProgram(program);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw Error(gl.getProgramInfoLog(program));
  gl.useProgram(program);
  const row = gl.getUniformLocation(program, 'row');
  function upload(name, unit, width, height, data) {
    gl.activeTexture(gl.TEXTURE0 + unit);
    gl.bindTexture(gl.TEXTURE_2D, gl.createTexture());
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.R32F, width, height, 0, gl.RED, gl.FLOAT, new Float32Array(data));
    gl.uniform1i(gl.getUniformLocation(program, name), unit);
  }
  upload('airyTex', 1, 256, 1, ${JSON.stringify(Array.from(airyLut))});
  upload('seidelTex', 2, 32, 32, ${JSON.stringify(Array.from(seidelGrid))});
  gl.activeTexture(gl.TEXTURE0);
  const fbo = gl.createFramebuffer();
  gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
  gl.disable(gl.DITHER);
  gl.viewport(0, 0, 1, 1);
  const targets = {};
  for (const [key, format] of [['float', gl.RGBA32F], ['unorm8', gl.RGBA8]]) {
    const texture = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.texStorage2D(gl.TEXTURE_2D, 1, format, 1, 1);
    targets[key] = texture;
  }
  const values = [];
  const fixtureTypes = ${JSON.stringify(rows.map(row => row.precision))};
  for (const [i, precision] of fixtureTypes.entries()) {
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, targets[precision], 0);
    if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE) throw Error('Incomplete '+precision);
    gl.uniform1i(row, i);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    const floating = precision === 'float';
    const pixel = floating ? new Float32Array(4) : new Uint8Array(4);
    gl.readPixels(0, 0, 1, 1, gl.RGBA, floating ? gl.FLOAT : gl.UNSIGNED_BYTE, pixel);
    const error = gl.getError();
    if (error !== gl.NO_ERROR) throw Error('GL error '+error+' at row '+i);
    values.push(Array.from(pixel, x => floating ? x : x / 255));
  }
  document.getElementById('result').textContent = JSON.stringify({ renderer, values });
} catch (error) {
  document.getElementById('result').textContent = JSON.stringify({ error: String(error) });
}
</script>`);
    const { stdout } = await promisify(execFile)(chrome, [
      '--headless=new', '--use-gl=angle', '--use-angle=metal', '--ignore-gpu-blocklist',
      '--no-first-run', '--no-default-browser-check', '--disable-background-networking',
      `--user-data-dir=${join(dir, 'chrome')}`, '--dump-dom', pathToFileURL(html).href,
    ], { timeout: 25000, maxBuffer: 1024 * 1024 });
    const payload = stdout.match(/<pre id="result">([^<]*)<\/pre>/)?.[1];
    if (!payload) throw new Error('Missing browser parity results');
    const measured = JSON.parse(payload.replaceAll('&lt;', '<').replaceAll('&gt;', '>').replaceAll('&amp;', '&'));
    if (measured.error) throw new Error(measured.error);
    result = measured;
  } finally {
    await rm(dir, { recursive: true, force: true, maxRetries: 3 });
  }
}, 30000);

it('checks every registered optics and camera kernel on Metal', () => {
  expect(kernels.map(kernel => kernel.id).sort()).toEqual(Object.keys(cases).sort());
  expect(result.renderer).toMatch(/Apple|Metal/i);
  expect(result.renderer).not.toMatch(/SwiftShader/i);
  expect(result.values).toHaveLength(rows.length);
});

it.each(kernels)('matches TS for $id', kernel => {
  for (const [i, row] of rows.entries()) {
    if (row.kernel !== kernel) continue;
    const reference = row.precision === 'float' ? row.reference : row.reference.map(x => Math.min(1, Math.max(0, x)));
    expectParity(result.values[i]!.slice(0, reference.length), reference, row.precision);
  }
});
