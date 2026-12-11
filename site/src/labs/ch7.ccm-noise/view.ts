import type { LabContext, LabFrame, LabView, ThemeMode } from '@ptp/lab-contract';
import { isp, patterns } from '@ptp/physics';
import { getGpuHub } from '../../runtime/gpu-hub';
import { createHiDpiCanvas2D, type HiDpiCanvas2D } from '../../runtime/canvas2d';
import { getPlotPalette } from '../shared/plot-theme';
import type { I18nKey } from '../../i18n/zh';
import { computeActiveCcm, type CcmNoiseParams, type CcmNoiseReadouts } from './manifest';

const VS = `
layout(location = 0) in vec2 aPos;
out vec2 vUv;
void main() {
  vUv = aPos * 0.5 + 0.5;
  gl_Position = vec4(aPos, 0.0, 1.0);
}
`;

// Top 68%: 24-patch Macbeth ColorChecker starting in wide overlapping camera RGB -> active CCM
// Bottom 32%: Dark shadow patch with independent sensor RGB Gaussian noise amplified by CCM cross-subtraction!
const FS = `
in vec2 vUv;
out vec4 fragColor;

uniform vec2 uRes;
uniform sampler2D uCheckerTex;
uniform mat3 uCcm;
uniform float uNoiseSigma;

float hash12(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}

vec3 gaussNoise(vec2 px) {
  vec3 u1 = max(vec3(1e-4), vec3(hash12(px + 1.1), hash12(px + 17.3), hash12(px + 41.7)));
  vec3 u2 = vec3(hash12(px + 73.2), hash12(px + 119.9), hash12(px + 211.4));
  return sqrt(-2.0 * log(u1)) * cos(6.2831853 * u2);
}

void main() {
  vec2 uv = vec2(vUv.x, 1.0 - vUv.y);
  vec2 px = floor(gl_FragCoord.xy * 0.5);
  vec3 noise = gaussNoise(px) * uNoiseSigma;

  vec3 camRgb;
  if (uv.y < 0.68) {
    // 6x4 ColorChecker with crisp dark bezel gaps between patches
    vec2 cell = vec2(uv.x * 6.0, (uv.y / 0.68) * 4.0);
    vec2 f = fract(cell);
    float mask = step(0.06, f.x) * step(f.x, 0.94) * step(0.08, f.y) * step(f.y, 0.92);
    vec2 centerUv = (floor(cell) + 0.5) / vec2(6.0, 4.0);
    vec3 patchCam = texture(uCheckerTex, centerUv).rgb;
    camRgb = mix(vec3(0.025), patchCam + noise * 0.55, mask);
  } else {
    // Shadow noise inspection strip (left: neutral 4% shadow, right: 12% shadow -> chroma speckles explode with CCM!)
    float baseL = uv.x < 0.5 ? 0.045 : 0.12;
    camRgb = vec3(baseL) + noise;
  }

  vec3 outLin = uCcm * camRgb;
  vec3 srgb = ptp_srgb_oetf(clamp(outLin, vec3(0.0), vec3(1.0)));

  // Horizontal separator between ColorChecker and Shadow Noise Strip
  float sep = 1.0 - smoothstep(0.6, 1.6, abs(uv.y - 0.68) * uRes.y);
  vec3 col = mix(srgb, vec3(0.95, 0.72, 0.26), sep * 0.85);
  fragColor = ptp_ditherPremul(vec4(col, 1.0), 0.0);
}
`;

export function createView(): LabView<CcmNoiseParams, CcmNoiseReadouts, I18nKey> {
  let ctx: LabContext<CcmNoiseParams, CcmNoiseReadouts, I18nKey> | null = null;
  let program: WebGLProgram | null = null;
  let checkerTex: WebGLTexture | null = null;
  let locs: Record<string, WebGLUniformLocation | null> = {};
  let c2d: HiDpiCanvas2D | null = null;
  let dirty = true;
  let unsubscribe: (() => void) | null = null;
  let resizeObs: ResizeObserver | null = null;

  const compile = () => {
    if (!ctx?.surface) return;
    const hub = getGpuHub();
    program = hub.program('ch7.ccm-noise.v1', {
      vs: VS,
      fs: FS,
      libs: ['ink', 'display'],
    });
    // Pre-encode 6x4 Macbeth ColorChecker in "camera native" linear space by applying inverse standard D65 CCM
    const stdCcm = computeActiveCcm({ strength: 1.0, illuminant_K: 6504, space: 'srgb', noiseSigma: 0.02 });
    const invStd = isp.invertMatrix(stdCcm);
    const srgbPatches = patterns.macbethColorChecker(6, 4, 'D65');
    const data = new Uint8Array(6 * 4 * 4);
    for (let i = 0; i < 24; i += 1) {
      const cam = isp.multiplyMatrixVector(invStd, [srgbPatches[i * 3]!, srgbPatches[i * 3 + 1]!, srgbPatches[i * 3 + 2]!]);
      data[i * 4] = Math.max(0, Math.min(255, Math.round(cam[0] * 255)));
      data[i * 4 + 1] = Math.max(0, Math.min(255, Math.round(cam[1] * 255)));
      data[i * 4 + 2] = Math.max(0, Math.min(255, Math.round(cam[2] * 255)));
      data[i * 4 + 3] = 255;
    }

    checkerTex = hub.texture('ch7.ccm-noise', {
      key: 'macbeth-cam',
      width: 6,
      height: 4,
      format: 'rgba8',
      recipe(gl, tex) {
        gl.bindTexture(gl.TEXTURE_2D, tex);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
        gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, 6, 4, gl.RGBA, gl.UNSIGNED_BYTE, data);
      },
    });

    const gl = ctx.surface.gl;
    locs = {
      uRes: gl.getUniformLocation(program, 'uRes'),
      uCheckerTex: gl.getUniformLocation(program, 'uCheckerTex'),
      uCcm: gl.getUniformLocation(program, 'uCcm'),
      uNoiseSigma: gl.getUniformLocation(program, 'uNoiseSigma'),
    };
  };

  const drawDiagram = () => {
    if (!ctx || !c2d) return;
    const p = ctx.store.get();
    const ccm = computeActiveCcm(p);
    const [vr, vg, vb] = isp.ccmNoiseVarianceGain(ccm);
    const pal = getPlotPalette(ctx.theme);
    const g = c2d.ctx;
    const W = c2d.width;
    const H = c2d.height;
    const isEn = ctx.locale === 'en';

    c2d.clear();
    g.fillStyle = pal.bg;
    g.fillRect(0, 0, W, H);

    // Top half: Live 3x3 CCM matrix (row-sum = 1.00) + Variance amplification bars
    g.fillStyle = pal.text;
    g.font = '600 11px ui-monospace, SFMono-Regular, monospace';
    g.fillText(isEn ? 'ACTIVE 3×3 CCM (ROW SUM = 1.00)' : '实时 3×3 CCM 矩阵 (行和恒为 1.00)', 14, 22);

    const rowCols = [pal.crimson, pal.emerald, pal.cyan];
    const rowNames = ['R', 'G', 'B'];
    const vars = [vr, vg, vb];
    for (let r = 0; r < 3; r += 1) {
      const y = 44 + r * 24;
      g.fillStyle = rowCols[r]!;
      g.font = '600 11px ui-monospace, SFMono-Regular, monospace';
      g.fillText(`${rowNames[r]}:`, 14, y);
      const row = ccm[r]!;
      g.fillStyle = pal.text;
      g.font = '11px ui-monospace, SFMono-Regular, monospace';
      g.fillText(
        `[${row[0] >= 0 ? ' ' : ''}${row[0].toFixed(2)}, ${row[1] >= 0 ? ' ' : ''}${row[1].toFixed(2)}, ${row[2] >= 0 ? ' ' : ''}${row[2].toFixed(2)}]`,
        36,
        y,
      );
      // Variance bar to the right
      const barX = Math.min(W - 100, 212);
      const maxBarW = Math.max(40, W - barX - 46);
      const bw = Math.min(maxBarW, (vars[r]! / 7.5) * maxBarW);
      g.fillStyle = pal.panel;
      g.fillRect(barX, y - 10, maxBarW, 12);
      g.fillStyle = rowCols[r]!;
      g.fillRect(barX, y - 10, bw, 12);
      g.fillStyle = pal.text;
      g.fillText(`${vars[r]!.toFixed(2)}×`, barX + maxBarW + 5, y);
    }

    // Bottom half: CIE xy Gamut Triangle Comparison (sRGB vs P3 vs Rec.2020)
    const chartTop = 122;
    const chartH = Math.max(96, H - chartTop - 22);
    const chartW = Math.min(W - 44, chartH * 1.15);
    const ox = 28;
    const oy = chartTop + chartH;

    const toPx = (x: number, y: number): [number, number] => [ox + (x / 0.8) * chartW, oy - (y / 0.9) * chartH];

    g.strokeStyle = pal.grid;
    g.lineWidth = 1;
    g.strokeRect(ox, chartTop, chartW, chartH);

    const drawTri = (pts: readonly [number, number][], stroke: string, dashed: boolean, lw: number) => {
      g.save();
      if (dashed) g.setLineDash([4, 3]);
      g.strokeStyle = stroke;
      g.lineWidth = lw;
      g.beginPath();
      pts.forEach(([x, y], idx) => {
        const [px, py] = toPx(x, y);
        if (idx === 0) g.moveTo(px, py);
        else g.lineTo(px, py);
      });
      g.closePath();
      g.stroke();
      g.restore();
    };

    const srgbPts: [number, number][] = [[0.64, 0.33], [0.30, 0.60], [0.15, 0.06]];
    const p3Pts: [number, number][] = [[0.68, 0.32], [0.265, 0.69], [0.15, 0.06]];
    const rec2020Pts: [number, number][] = [[0.708, 0.292], [0.17, 0.797], [0.131, 0.046]];

    drawTri(rec2020Pts, pal.violet, p.space !== 'rec2020', p.space === 'rec2020' ? 2.4 : 1.1);
    drawTri(p3Pts, pal.cyan, p.space !== 'displayP3', p.space === 'displayP3' ? 2.4 : 1.1);
    drawTri(srgbPts, pal.amber, p.space !== 'srgb', p.space === 'srgb' ? 2.4 : 1.1);

    // D65 white point marker
    const [wx, wy] = toPx(0.3127, 0.329);
    g.fillStyle = pal.text;
    g.beginPath();
    g.arc(wx, wy, 3.2, 0, Math.PI * 2);
    g.fill();

    // Legend on right of gamut box
    const lx = ox + chartW + 12;
    if (lx + 64 < W) {
      g.font = '600 10px ui-monospace, SFMono-Regular, monospace';
      g.fillStyle = pal.amber;
      g.fillText('— sRGB', lx, chartTop + 18);
      g.fillStyle = pal.cyan;
      g.fillText('— Display P3', lx, chartTop + 36);
      g.fillStyle = pal.violet;
      g.fillText('— Rec.2020', lx, chartTop + 54);
      g.fillStyle = pal.muted;
      g.fillText('• D65', lx, chartTop + 72);
    }
  };

  return {
    mount(labCtx) {
      ctx = labCtx;
      compile();
      const glCanvas = ctx.root.querySelector<HTMLCanvasElement>('[data-lab-canvas]');
      const c2dCanvas = ctx.root.querySelector<HTMLCanvasElement>('[data-lab-c2d]');
      if (c2dCanvas) c2d = createHiDpiCanvas2D(c2dCanvas);

      if (typeof ResizeObserver !== 'undefined') {
        const sync = () => {
          if (glCanvas && ctx?.surface) {
            const r = glCanvas.getBoundingClientRect();
            if (r.width > 0 && r.height > 0) ctx.surface.resize(r.width, r.height);
          }
          if (c2dCanvas && c2d) {
            const r = c2dCanvas.getBoundingClientRect();
            if (r.width > 0 && r.height > 0) c2d.resize(r.width, r.height);
          }
          dirty = true;
          ctx?.requestFrame();
        };
        resizeObs = new ResizeObserver(sync);
        if (glCanvas) resizeObs.observe(glCanvas);
        if (c2dCanvas) resizeObs.observe(c2dCanvas);
        sync();
      }

      unsubscribe = ctx.store.subscribe(() => {
        dirty = true;
        ctx?.requestFrame();
      });
    },
    render(_frame: LabFrame) {
      if (!ctx) return;
      drawDiagram();
      if (!ctx.surface || !program || !checkerTex || !ctx.surface.begin()) {
        dirty = false;
        return;
      }
      const gl = ctx.surface.gl;
      const p = ctx.store.get();
      const ccm = computeActiveCcm(p);
      // GLSL mat3 takes column-major floats
      const colMajor = new Float32Array(isp.transposeMatrix(ccm).flat());

      gl.useProgram(program);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, checkerTex);
      if (locs.uCheckerTex) gl.uniform1i(locs.uCheckerTex, 0);
      if (locs.uRes) gl.uniform2f(locs.uRes, ctx.surface.width, ctx.surface.height);
      if (locs.uCcm) gl.uniformMatrix3fv(locs.uCcm, false, colMajor);
      if (locs.uNoiseSigma) gl.uniform1f(locs.uNoiseSigma, p.noiseSigma);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      ctx.surface.end();
      dirty = false;
    },
    needsFrame() {
      return dirty;
    },
    onTheme(_theme: ThemeMode) {
      dirty = true;
      ctx?.requestFrame();
    },
    setReducedMotion() {
      dirty = true;
    },
    onGpuLost() {
      program = null;
      checkerTex = null;
    },
    async onGpuRestored() {
      compile();
      dirty = true;
      ctx?.requestFrame();
    },
    suspend() {
      dirty = false;
    },
    resume() {
      dirty = true;
      ctx?.requestFrame();
    },
    dispose() {
      unsubscribe?.();
      resizeObs?.disconnect();
      program = null;
      checkerTex = null;
      c2d = null;
      ctx = null;
    },
  };
}
