import type { LabContext, LabFrame, LabView, ThemeMode } from '@ptp/lab-contract';
import { getGpuHub } from '../../runtime/gpu-hub';
import { createHiDpiCanvas2D, type HiDpiCanvas2D } from '../../runtime/canvas2d';
import { getPlotPalette } from '../shared/plot-theme';
import type { I18nKey } from '../../i18n/zh';
import { evaluateStepProfile, type BilateralUsmParams, type BilateralUsmReadouts } from './manifest';

const IMG_W = 192;
const IMG_H = 144;

const VS = `
layout(location = 0) in vec2 aPos;
out vec2 vUv;
void main() {
  vUv = aPos * 0.5 + 0.5;
  gl_Position = vec4(aPos, 0.0, 1.0);
}
`;

// Uses @ptp/shader-kernels ptp_bilateral_filter directly! Left = noisy input, Right = Gaussian / Bilateral / USM
const FS = `
in vec2 vUv;
out vec4 fragColor;

uniform vec2 uRes;
uniform highp sampler2D uSrcTex;
uniform int uMode;
uniform float uSigmaS;
uniform float uSigmaR;
uniform float uAmount;

void main() {
  ivec2 sz = textureSize(uSrcTex, 0);
  vec2 uv = vec2(vUv.x, 1.0 - vUv.y);
  ivec2 px = clamp(ivec2(floor(uv * vec2(sz))), ivec2(0), sz - 1);
  float raw = texelFetch(uSrcTex, px, 0).r;

  float outV = raw;
  if (vUv.x >= 0.36) {
    int radius = clamp(int(ceil(uSigmaS * 1.8)), 1, 4);
    if (uMode == 0) {
      // Gaussian = Bilateral with huge range sigma
      outV = ptp_bilateral_filter(uSrcTex, px, radius, uSigmaS, 100.0);
    } else if (uMode == 1) {
      outV = ptp_bilateral_filter(uSrcTex, px, radius, uSigmaS, max(0.02, uSigmaR));
    } else {
      float blur = ptp_bilateral_filter(uSrcTex, px, radius, uSigmaS, 100.0);
      outV = raw + uAmount * (raw - blur);
    }
  }

  float g = ptp_srgb_oetf(clamp(outV, 0.0, 1.0));
  vec3 col = vec3(g);
  // Highlight USM clipping (bright white halo overshoot > 1.0 in amber, dark undershoot < 0.0 in cyan)
  if (vUv.x >= 0.36 && uMode == 2) {
    if (outV > 0.99) col = mix(col, vec3(1.0, 0.78, 0.25), 0.45);
    else if (outV < 0.01) col = mix(col, vec3(0.22, 0.78, 1.0), 0.45);
  }

  // Horizontal scanline marker (y = 0.50) corresponding to the 1D profile plot
  float scan = 1.0 - smoothstep(0.5, 1.4, abs(uv.y - 0.5) * uRes.y);
  float split = 1.0 - smoothstep(0.6, 1.6, abs(vUv.x - 0.36) * uRes.x);
  col = mix(col, vec3(0.24, 0.78, 1.0), scan * 0.55);
  col = mix(col, vec3(0.95, 0.72, 0.26), split * 0.88);
  fragColor = ptp_ditherPremul(vec4(col, 1.0), 0.0);
}
`;

export function createView(): LabView<BilateralUsmParams, BilateralUsmReadouts, I18nKey> {
  let ctx: LabContext<BilateralUsmParams, BilateralUsmReadouts, I18nKey> | null = null;
  let program: WebGLProgram | null = null;
  let srcTex: WebGLTexture | null = null;
  let locs: Record<string, WebGLUniformLocation | null> = {};
  let c2d: HiDpiCanvas2D | null = null;
  let uploadedNoise = -1;
  let dirty = true;
  let unsubscribe: (() => void) | null = null;
  let resizeObs: ResizeObserver | null = null;

  const uploadNoisyTarget = (noiseAmp: number) => {
    if (!ctx?.surface || !srcTex) return;
    const gl = ctx.surface.gl;
    const bytes = new Uint8Array(IMG_W * IMG_H);
    let s = 1337;
    const rand = () => {
      s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
      return s / 0x100000000;
    };
    for (let y = 0; y < IMG_H; y += 1) {
      for (let x = 0; x < IMG_W; x += 1) {
        const u = x / IMG_W;
        const v = y / IMG_H;
        // Architectural high-contrast step-edge silhouette (dark sky + bright facade + dark window + circle)
        let base = 0.14;
        if (u > 0.52 && v > 0.18 && v < 0.86) base = 0.86;
        if (u > 0.68 && u < 0.84 && v > 0.34 && v < 0.66) base = 0.16;
        if (Math.hypot((u - 0.25) * 1.33, v - 0.5) < 0.22) base = 0.82;
        const n = (rand() + rand() + rand() - 1.5) * noiseAmp * 1.8;
        bytes[y * IMG_W + x] = Math.max(0, Math.min(255, Math.round((base + n) * 255)));
      }
    }
    gl.bindTexture(gl.TEXTURE_2D, srcTex);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
    gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, IMG_W, IMG_H, gl.RED, gl.UNSIGNED_BYTE, bytes);
    gl.bindTexture(gl.TEXTURE_2D, null);
    uploadedNoise = noiseAmp;
  };

  const compile = () => {
    if (!ctx?.surface) return;
    const hub = getGpuHub();
    program = hub.program('ch8.bilateral-usm.v1', {
      vs: VS,
      fs: FS,
      libs: ['ink', 'display'],
    });
    srcTex = hub.texture('ch8.bilateral-usm', {
      key: 'step-target',
      width: IMG_W,
      height: IMG_H,
      format: 'r8',
    });
    const gl = ctx.surface.gl;
    locs = {
      uRes: gl.getUniformLocation(program, 'uRes'),
      uSrcTex: gl.getUniformLocation(program, 'uSrcTex'),
      uMode: gl.getUniformLocation(program, 'uMode'),
      uSigmaS: gl.getUniformLocation(program, 'uSigmaS'),
      uSigmaR: gl.getUniformLocation(program, 'uSigmaR'),
      uAmount: gl.getUniformLocation(program, 'uAmount'),
    };
    uploadNoisyTarget(ctx.store.get().noise);
  };

  const drawProfile = () => {
    if (!ctx || !c2d) return;
    const p = ctx.store.get();
    const res = evaluateStepProfile(p);
    const pal = getPlotPalette(ctx.theme);
    const g = c2d.ctx;
    const W = c2d.width;
    const H = c2d.height;
    const isEn = ctx.locale === 'en';

    c2d.clear();
    g.fillStyle = pal.bg;
    g.fillRect(0, 0, W, H);

    g.fillStyle = pal.text;
    g.font = '600 11px ui-monospace, SFMono-Regular, monospace';
    g.fillText(isEn ? '1D STEP-EDGE LUMINANCE PROFILE (0.10 → 0.90)' : '1D 阶跃边缘亮度剖面 (0.10 → 0.90)', 12, 20);

    const padL = 34;
    const padR = 14;
    const padT = 34;
    const padB = 34;
    const cw = W - padL - padR;
    const ch = Math.max(80, H - padT - padB);

    const yMin = -0.35;
    const yMax = 1.35;
    const toX = (i: number) => padL + (i / (res.clean.length - 1)) * cw;
    const toY = (v: number) => padT + (1 - (v - yMin) / (yMax - yMin)) * ch;

    // Reference bands [0.0, 1.0]
    g.strokeStyle = pal.grid;
    g.lineWidth = 1;
    for (const yv of [0, 0.5, 1.0]) {
      const y = toY(yv);
      g.beginPath();
      g.moveTo(padL, y);
      g.lineTo(W - padR, y);
      g.stroke();
      g.fillStyle = pal.muted;
      g.font = '10px ui-monospace, SFMono-Regular, monospace';
      g.fillText(yv.toFixed(1), 6, y + 3);
    }

    const drawSeries = (arr: Float64Array, stroke: string, width: number, dashed = false) => {
      g.save();
      if (dashed) g.setLineDash([4, 3]);
      g.strokeStyle = stroke;
      g.lineWidth = width;
      g.beginPath();
      for (let i = 0; i < arr.length; i += 1) {
        const x = toX(i);
        const y = toY(arr[i]!);
        if (i === 0) g.moveTo(x, y);
        else g.lineTo(x, y);
      }
      g.stroke();
      g.restore();
    };

    drawSeries(res.noisy, pal.muted, 1.2, true);
    drawSeries(res.gauss, pal.violet, p.mode === 'gaussian' ? 2.5 : 1.1, p.mode !== 'gaussian');
    drawSeries(res.bilat, pal.emerald, p.mode === 'bilateral' ? 2.5 : 1.1, p.mode !== 'bilateral');
    if (p.mode === 'usm') {
      drawSeries(res.usm, pal.amber, 2.6, false);
    }

    // Legend
    const ly = H - 12;
    g.font = '600 10px ui-monospace, SFMono-Regular, monospace';
    g.fillStyle = pal.muted;
    g.fillText('-- Input', padL, ly);
    g.fillStyle = pal.violet;
    g.fillText('— Gauss', padL + 68, ly);
    g.fillStyle = pal.emerald;
    g.fillText('— Bilateral', padL + 130, ly);
    if (p.mode === 'usm') {
      g.fillStyle = pal.amber;
      g.fillText('— USM Halo', padL + 216, ly);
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

      unsubscribe = ctx.store.subscribe((p) => {
        if (Math.abs(p.noise - uploadedNoise) > 1e-4) {
          uploadNoisyTarget(p.noise);
        }
        dirty = true;
        ctx?.requestFrame();
      });
    },
    render(_frame: LabFrame) {
      if (!ctx) return;
      drawProfile();
      if (!ctx.surface || !program || !srcTex || !ctx.surface.begin()) {
        dirty = false;
        return;
      }
      const gl = ctx.surface.gl;
      const p = ctx.store.get();
      const mIdx = p.mode === 'gaussian' ? 0 : p.mode === 'bilateral' ? 1 : 2;

      gl.useProgram(program);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, srcTex);
      if (locs.uSrcTex) gl.uniform1i(locs.uSrcTex, 0);
      if (locs.uRes) gl.uniform2f(locs.uRes, ctx.surface.width, ctx.surface.height);
      if (locs.uMode) gl.uniform1i(locs.uMode, mIdx);
      if (locs.uSigmaS) gl.uniform1f(locs.uSigmaS, p.sigmaSpatial);
      if (locs.uSigmaR) gl.uniform1f(locs.uSigmaR, p.sigmaRange);
      if (locs.uAmount) gl.uniform1f(locs.uAmount, p.usmAmount);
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
      srcTex = null;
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
      srcTex = null;
      c2d = null;
      ctx = null;
    },
  };
}
