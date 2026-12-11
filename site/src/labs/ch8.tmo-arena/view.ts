import type { LabContext, LabFrame, LabView, ThemeMode } from '@ptp/lab-contract';
import { getGpuHub } from '../../runtime/gpu-hub';
import { createHiDpiCanvas2D, type HiDpiCanvas2D } from '../../runtime/canvas2d';
import { getPlotPalette } from '../shared/plot-theme';
import type { I18nKey } from '../../i18n/zh';
import { evalTmoScalar, type TmoArenaParams, type TmoArenaReadouts } from './manifest';

const VS = `
layout(location = 0) in vec2 aPos;
out vec2 vUv;
void main() {
  vUv = aPos * 0.5 + 0.5;
  gl_Position = vec4(aPos, 0.0, 1.0);
}
`;

// Uses @ptp/shader-kernels ptp_aces_filmic, ptp_agx_tonemap, and ptp_srgb_oetf directly!
const FS = `
in vec2 vUv;
out vec4 fragColor;

uniform vec2 uRes;
uniform int uOp;
uniform float uExposure;
uniform int uScene;

float hableRaw(float x) {
  float A = 0.22, B = 0.30, C = 0.10, D = 0.20, E = 0.01, F = 0.30;
  return ((x * (A * x + C * B) + D * E) / (x * (A * x + B) + D * F)) - E / F;
}

vec3 hableRgb(vec3 c) {
  float w = hableRaw(11.2);
  return clamp(vec3(hableRaw(c.r * 2.0), hableRaw(c.g * 2.0), hableRaw(c.b * 2.0)) / w, 0.0, 1.0);
}

vec3 applyTmo(vec3 lin, int op) {
  if (op == 0) return clamp(lin, 0.0, 1.0);
  if (op == 1) return clamp(lin * (1.0 + lin / 16.0) / (1.0 + lin), 0.0, 1.0);
  if (op == 2) return hableRgb(lin);
  if (op == 3) return ptp_aces_filmic(lin);
  return ptp_agx_tonemap(lin);
}

void main() {
  vec2 uv = vec2(vUv.x, 1.0 - vUv.y);
  vec3 hdr;

  if (uScene == 0) {
    // High-saturation HDR neon scene (matching packages/physics patterns/hdrNeonScene + green sign + spotlight!)
    float dRed = length(vec2(uv.y - 0.28 - 0.13 * (uv.x - 0.5), max(0.0, abs(uv.x - 0.5) - 0.36)));
    float redTube = exp(-0.5 * pow(dRed / 0.011, 2.0)) + 0.07 * exp(-0.5 * pow(dRed / 0.055, 2.0));

    float dBlue = length(vec2(uv.y - 0.64 + 0.11 * (uv.x - 0.5), max(0.0, abs(uv.x - 0.5) - 0.36)));
    float blueTube = exp(-0.5 * pow(dBlue / 0.011, 2.0)) + 0.07 * exp(-0.5 * pow(dBlue / 0.055, 2.0));

    float dGreen = length((uv - vec2(0.50, 0.46)) * vec2(1.4, 1.0));
    float ringG = exp(-0.5 * pow((dGreen - 0.13) / 0.012, 2.0)) + 0.06 * exp(-0.5 * pow((dGreen - 0.13) / 0.048, 2.0));

    vec3 ambient = vec3(0.012, 0.014, 0.022) + vec3(0.015 * uv.y);
    hdr = ambient
      + vec3(10.0, 0.18, 0.08) * redTube
      + vec3(0.08, 0.14, 14.0) * blueTube
      + vec3(0.10, 9.0, 0.22) * ringG;
  } else {
    // Backlit sunset over water with intense solar disc (25x linear) + fiery horizon
    float sunD = length((uv - vec2(0.50, 0.44)) * vec2(1.45, 1.0));
    float sun = exp(-sunD * sunD * 90.0) * 18.0 + exp(-sunD * sunD * 9.0) * 1.4;
    vec3 sky = mix(vec3(0.95, 0.32, 0.08), vec3(0.06, 0.14, 0.42), clamp(1.0 - uv.y * 1.65, 0.0, 1.0));
    if (uv.y > 0.62) {
      float ripple = 0.5 + 0.5 * sin(uv.y * 180.0 + sin(uv.x * 24.0) * 2.0);
      float refl = exp(-pow((uv.x - 0.50) * 5.2, 2.0)) * (0.4 + 0.8 * ripple) * 5.5;
      hdr = vec3(0.03, 0.05, 0.09) + vec3(1.0, 0.45, 0.12) * refl;
    } else {
      hdr = sky * 0.45 + vec3(1.0, 0.68, 0.35) * sun;
    }
  }

  vec3 linMapped = applyTmo(hdr * (uExposure * 0.5), uOp);
  vec3 srgb = ptp_srgb_oetf(clamp(linMapped, 0.0, 1.0));
  fragColor = ptp_ditherPremul(vec4(srgb, 1.0), 0.0);
}
`;

export function createView(): LabView<TmoArenaParams, TmoArenaReadouts, I18nKey> {
  let ctx: LabContext<TmoArenaParams, TmoArenaReadouts, I18nKey> | null = null;
  let program: WebGLProgram | null = null;
  let locs: Record<string, WebGLUniformLocation | null> = {};
  let c2d: HiDpiCanvas2D | null = null;
  let dirty = true;
  let unsubscribe: (() => void) | null = null;
  let resizeObs: ResizeObserver | null = null;

  const compile = () => {
    if (!ctx?.surface) return;
    const hub = getGpuHub();
    program = hub.program('ch8.tmo-arena.v1', {
      vs: VS,
      fs: FS,
      libs: ['ink', 'display'],
    });
    const gl = ctx.surface.gl;
    locs = {
      uRes: gl.getUniformLocation(program, 'uRes'),
      uOp: gl.getUniformLocation(program, 'uOp'),
      uExposure: gl.getUniformLocation(program, 'uExposure'),
      uScene: gl.getUniformLocation(program, 'uScene'),
    };
  };

  const drawCurve = () => {
    if (!ctx || !c2d) return;
    const p = ctx.store.get();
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
    g.fillText(isEn ? 'LOG-EV TONE MAPPING S-CURVE (0.01 → 16×)' : '对数曝光色调映射 S 曲线 (0.01× → 16×)', 12, 20);

    const padL = 34;
    const padR = 16;
    const padT = 32;
    const padB = 34;
    const cw = W - padL - padR;
    const ch = Math.max(90, H - padT - padB);

    const evMin = -6; // 2^-6 ~ 0.0156
    const evMax = 4;  // 2^4 = 16
    const evToX = (ev: number) => padL + ((ev - evMin) / (evMax - evMin)) * cw;
    const yToPx = (y: number) => padT + (1 - Math.max(0, Math.min(1, y))) * ch;

    g.strokeStyle = pal.grid;
    g.lineWidth = 1;
    for (const ev of [-4, -2, 0, 2, 4]) {
      const x = evToX(ev);
      g.beginPath();
      g.moveTo(x, padT);
      g.lineTo(x, padT + ch);
      g.stroke();
      g.fillStyle = pal.muted;
      g.font = '10px ui-monospace, SFMono-Regular, monospace';
      g.fillText(`${ev >= 0 ? '+' : ''}${ev}EV`, x - 12, padT + ch + 14);
    }
    for (const yv of [0, 0.5, 1.0]) {
      const y = yToPx(yv);
      g.beginPath();
      g.moveTo(padL, y);
      g.lineTo(W - padR, y);
      g.stroke();
      g.fillStyle = pal.muted;
      g.fillText(yv.toFixed(1), 6, y + 3);
    }

    const curves: Array<{ op: TmoArenaParams['operator']; label: string; color: string }> = [
      { op: 'linear', label: 'Linear', color: pal.muted },
      { op: 'reinhard', label: 'Reinhard', color: pal.violet },
      { op: 'hable', label: 'Hable', color: pal.cyan },
      { op: 'aces', label: 'ACES', color: pal.crimson },
      { op: 'agx', label: 'AgX', color: pal.amber },
    ];

    for (const c of curves) {
      const active = p.operator === c.op;
      g.save();
      if (!active) g.setLineDash([4, 3]);
      g.strokeStyle = c.color;
      g.lineWidth = active ? 2.8 : 1.2;
      g.beginPath();
      for (let i = 0; i <= 100; i += 1) {
        const ev = evMin + (i / 100) * (evMax - evMin);
        const lin = 2 ** ev;
        const out = evalTmoScalar(lin, c.op);
        const px = evToX(ev);
        const py = yToPx(out);
        if (i === 0) g.moveTo(px, py);
        else g.lineTo(px, py);
      }
      g.stroke();
      g.restore();
    }

    // Legend
    let lx = padL;
    g.font = '600 10px ui-monospace, SFMono-Regular, monospace';
    for (const c of curves) {
      g.fillStyle = c.color;
      g.fillText(c.label, lx, H - 8);
      lx += c.label.length * 7 + 12;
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
      drawCurve();
      if (!ctx.surface || !program || !ctx.surface.begin()) {
        dirty = false;
        return;
      }
      const gl = ctx.surface.gl;
      const p = ctx.store.get();
      const opIdx =
        p.operator === 'linear' ? 0 : p.operator === 'reinhard' ? 1 : p.operator === 'hable' ? 2 : p.operator === 'aces' ? 3 : 4;
      gl.useProgram(program);
      if (locs.uRes) gl.uniform2f(locs.uRes, ctx.surface.width, ctx.surface.height);
      if (locs.uOp) gl.uniform1i(locs.uOp, opIdx);
      if (locs.uExposure) gl.uniform1f(locs.uExposure, p.exposure_x);
      if (locs.uScene) gl.uniform1i(locs.uScene, p.scene === 'neon' ? 0 : 1);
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
      c2d = null;
      ctx = null;
    },
  };
}
