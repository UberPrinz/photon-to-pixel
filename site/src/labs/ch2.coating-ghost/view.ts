import type { LabContext, LabFrame, LabView, ThemeMode } from '@ptp/lab-contract';
import { data, optics } from '@ptp/physics';
import { getGpuHub } from '../../runtime/gpu-hub';
import { createHiDpiCanvas2D, type HiDpiCanvas2D } from '../../runtime/canvas2d';
import { getPlotPalette } from '../shared/plot-theme';
import type { I18nKey } from '../../i18n/zh';
import { coatingLayersFor, type CoatingParams, type CoatingReadouts } from './manifest';

const VS = `
layout(location = 0) in vec2 aPos;
out vec2 vUv;
void main() {
  vUv = aPos * 0.5 + 0.5;
  gl_Position = vec4(aPos, 0.0, 1.0);
}
`;

// Real-time backlit lens veiling glare + polygonal spectral ghosts driven by exact RGB coating reflectance
const FS = `
in vec2 vUv;
out vec4 fragColor;

uniform vec2 uRes;
uniform vec3 uReflRgb;
uniform float uInterfaces;
uniform float uSunAngle;

float sdHexagon(vec2 p, float r) {
  const vec3 k = vec3(-0.866025404, 0.5, 0.577350269);
  p = abs(p);
  p -= 2.0 * min(dot(k.xy, p), 0.0) * k.xy;
  p -= vec2(clamp(p.x, -k.z * r, k.z * r), r);
  return length(p) * sign(p.y);
}

void main() {
  vec2 aspect = vec2(uRes.x / max(uRes.y, 1.0), 1.0);
  vec2 p = (vUv - 0.5) * 2.0 * aspect;

  // Backlit sun source position
  vec2 sun = vec2(clamp(uSunAngle / 26.0, -0.95, 0.95) * aspect.x * 0.78, 0.42);
  float dSun = length(p - sun);
  vec3 sunCore = vec3(1.0, 0.94, 0.80) * (exp(-dSun * 11.0) * 2.6 + exp(-dSun * 3.4) * 0.55);

  // Ghost strength scales with K*(K-1)/2 two-bounce reflectance squared
  float bounceScale = clamp((uInterfaces * (uInterfaces - 1.0)) / 132.0, 0.1, 2.8);
  vec3 ghostCol = uReflRgb * uReflRgb * 520.0 * bounceScale;

  // 5 polygonal ghosts aligned along sun -> optical axis -> opposite corner
  vec3 ghosts = vec3(0.0);
  float pos[5] = float[5](0.35, -0.25, -0.68, -1.05, -1.42);
  float rad[5] = float[5](0.16, 0.11, 0.22, 0.14, 0.28);
  for (int i = 0; i < 5; i++) {
    vec2 gPos = sun * pos[i];
    float d = sdHexagon(p - gPos, rad[i]);
    float fill = (1.0 - smoothstep(-0.02, 0.03, d)) * 0.35;
    float rim = (1.0 - smoothstep(0.0, 0.025, abs(d))) * 0.55;
    vec3 chromaShift = i % 2 == 0 ? vec3(0.85, 1.15, 0.95) : vec3(1.1, 0.85, 1.25);
    ghosts += ghostCol * chromaShift * (fill + rim);
  }

  // Veiling glare (broad diffuse haze washing out dark shadow contrast)
  float avgR = (uReflRgb.r + uReflRgb.g + uReflRgb.b) / 3.0;
  float veil = clamp(avgR * uInterfaces * 1.15, 0.0, 0.65) * exp(-dSun * 0.65);

  // Subtle dark mountain silhouette to demonstrate contrast loss under veiling glare
  float ridge = -0.35 + 0.18 * sin(p.x * 2.8 + 0.7) + 0.08 * cos(p.x * 6.5);
  float mountain = 1.0 - smoothstep(ridge - 0.01, ridge + 0.01, p.y);
  vec3 scene = mix(vec3(0.06, 0.09, 0.15), vec3(0.02, 0.025, 0.035), mountain);

  vec3 total = scene + sunCore + ghosts + vec3(veil * 0.85);
  // Class A optical viewfinder cavity: stays a true dark-chamber exposure in both Dark & Light themes (AGENTS.md §5.3)
  vec3 srgb = ptp_linearToSrgb(ptp_tonemap(total, 1.15));
  fragColor = ptp_ditherPremul(vec4(srgb, 1.0), 0.0);
}
`;

export function createView(): LabView<CoatingParams, CoatingReadouts, I18nKey> {
  let ctx: LabContext<CoatingParams, CoatingReadouts, I18nKey> | null = null;
  let program: WebGLProgram | null = null;
  let locs: Record<string, WebGLUniformLocation | null> = {};
  let c2d: HiDpiCanvas2D | null = null;
  let theme: ThemeMode = 'dark';
  let dirty = true;
  let unsubscribe: (() => void) | null = null;
  let resizeObs: ResizeObserver | null = null;

  const compile = () => {
    if (!ctx?.surface) return;
    const hub = getGpuHub();
    program = hub.program('ch2.coating-ghost.v1', {
      vs: VS,
      fs: FS,
      libs: ['ink'],
    });
    const gl = ctx.surface.gl;
    locs = {
      uRes: gl.getUniformLocation(program, 'uRes'),
      uReflRgb: gl.getUniformLocation(program, 'uReflRgb'),
      uInterfaces: gl.getUniformLocation(program, 'uInterfaces'),
      uSunAngle: gl.getUniformLocation(program, 'uSunAngle'),
    };
  };

  const drawChart = () => {
    if (!ctx || !c2d) return;
    const { ctx: g, width: W, height: H } = c2d;
    const pal = getPlotPalette(theme);
    const p = ctx.store.get();
    const isEn = ctx.locale === 'en';
    const nSub = data.OPTICAL_GLASS['N-BK7'].nd;
    const layers = coatingLayersFor(p.coating, p.thickness_nm);

    g.clearRect(0, 0, W, H);
    g.fillStyle = pal.bg;
    g.fillRect(0, 0, W, H);

    // Top 58%: Spectral Reflectance R(λ) across 400..700 nm
    const padL = 38;
    const padR = 14;
    const topY = 28;
    const chartH = Math.max(70, Math.round(H * 0.48));
    const chartW = Math.max(80, W - padL - padR);

    g.fillStyle = pal.text;
    g.font = '600 11px ui-monospace, SFMono-Regular, Menlo, monospace';
    g.textAlign = 'left';
    g.fillText(isEn ? 'SINGLE-SURFACE R(λ) · 2×2 MATRIX' : '单面反射率 R(λ) · 2×2 特征矩阵', 12, 18);

    const maxR = 0.05; // 5%
    g.strokeStyle = pal.grid;
    g.fillStyle = pal.muted;
    g.font = '10px ui-monospace, SFMono-Regular, Menlo, monospace';
    g.textAlign = 'right';
    for (let i = 0; i <= 5; i++) {
      const y = topY + (chartH * i) / 5;
      g.beginPath();
      g.moveTo(padL, y);
      g.lineTo(padL + chartW, y);
      g.stroke();
      g.fillText(`${5 - i}%`, padL - 5, y + 3);
    }

    // Bare glass 4.22% baseline
    const bareR = optics.thinFilm(550, 0, 1.0, nSub, []).Ravg;
    const bareY = topY + chartH - (bareR / maxR) * chartH;
    g.save();
    g.setLineDash([4, 3]);
    g.strokeStyle = pal.crimson;
    g.beginPath();
    g.moveTo(padL, bareY);
    g.lineTo(padL + chartW, bareY);
    g.stroke();
    g.restore();

    // Active coating R(λ)
    g.beginPath();
    for (let i = 0; i <= 75; i++) {
      const nm = 400 + (i / 75) * 300;
      const r = optics.thinFilm(nm, 0, 1.0, nSub, layers).Ravg;
      const x = padL + (i / 75) * chartW;
      const y = topY + chartH - Math.min(1, r / maxR) * chartH;
      if (i === 0) g.moveTo(x, y);
      else g.lineTo(x, y);
    }
    g.strokeStyle = pal.emerald;
    g.lineWidth = 2.2;
    g.stroke();

    // Bottom 36%: Destructive phase-cancellation wave visualization (550 nm)
    const waveY = topY + chartH + 26;
    const waveH = Math.max(46, H - waveY - 14);
    const midY = waveY + waveH * 0.5;
    const phaseDiff = p.coating === 'none' ? 0 : (4 * Math.PI * 1.38 * p.thickness_nm) / 550;

    g.fillStyle = pal.muted;
    g.textAlign = 'left';
    g.font = '10px ui-monospace, SFMono-Regular, Menlo, monospace';
    g.fillText(
      isEn ? `WAVE INTERFERENCE Δφ = ${((phaseDiff * 180) / Math.PI).toFixed(0)}°` : `反射波相位差 Δφ = ${((phaseDiff * 180) / Math.PI).toFixed(0)}°`,
      padL,
      waveY - 6,
    );

    const drawSine = (phase: number, amp: number, color: string, lw: number, dashed = false) => {
      g.save();
      if (dashed) g.setLineDash([3, 3]);
      g.beginPath();
      for (let i = 0; i <= 80; i++) {
        const t = (i / 80) * Math.PI * 4;
        const x = padL + (i / 80) * chartW;
        const y = midY - Math.sin(t + phase) * amp;
        if (i === 0) g.moveTo(x, y);
        else g.lineTo(x, y);
      }
      g.strokeStyle = color;
      g.lineWidth = lw;
      g.stroke();
      g.restore();
    };

    const amp = waveH * 0.36;
    drawSine(0, amp * 0.65, pal.cyan, 1.3, true);
    drawSine(phaseDiff, amp * 0.65, pal.amber, 1.3, true);

    // Sum wave (resultant reflection amplitude)
    g.beginPath();
    for (let i = 0; i <= 80; i++) {
      const t = (i / 80) * Math.PI * 4;
      const sum = p.coating === 'none'
        ? Math.sin(t) * 1.0
        : (Math.sin(t) + Math.sin(t + phaseDiff)) * (p.coating === 'qhq' ? 0.14 : 0.5);
      const x = padL + (i / 80) * chartW;
      const y = midY - sum * amp;
      if (i === 0) g.moveTo(x, y);
      else g.lineTo(x, y);
    }
    g.strokeStyle = pal.text;
    g.lineWidth = 2;
    g.stroke();

    dirty = false;
  };

  return {
    mount(labCtx) {
      ctx = labCtx;
      theme = labCtx.theme;
      compile();

      const glCanvas = ctx.root.querySelector<HTMLCanvasElement>('[data-lab-canvas]');
      const c2dCanvas = ctx.root.querySelector<HTMLCanvasElement>('[data-lab-c2d]');
      if (c2dCanvas) c2d = createHiDpiCanvas2D(c2dCanvas, 2);

      const syncSize = () => {
        if (glCanvas && ctx?.surface) {
          const r = glCanvas.getBoundingClientRect();
          if (r.width > 0 && r.height > 0) ctx.surface.resize(r.width, r.height);
        }
        if (c2dCanvas && c2d) {
          const r = c2dCanvas.getBoundingClientRect();
          if (r.width > 0 && r.height > 0) c2d.resize(r.width, r.height, 2);
        }
        dirty = true;
        ctx?.requestFrame();
      };

      if (typeof ResizeObserver !== 'undefined') {
        resizeObs = new ResizeObserver(syncSize);
        if (glCanvas) resizeObs.observe(glCanvas);
        if (c2dCanvas) resizeObs.observe(c2dCanvas);
      }
      syncSize();
      unsubscribe = ctx.store.subscribe(() => {
        dirty = true;
        ctx?.requestFrame();
      });
    },
    render(_frame: LabFrame) {
      if (!ctx) return;
      const p = ctx.store.get();
      if (ctx.surface && program && ctx.surface.begin()) {
        const gl = ctx.surface.gl;
        const nSub = data.OPTICAL_GLASS['N-BK7'].nd;
        const layers = coatingLayersFor(p.coating, p.thickness_nm);
        const rR = optics.thinFilm(640, 0, 1.0, nSub, layers).Ravg;
        const rG = optics.thinFilm(540, 0, 1.0, nSub, layers).Ravg;
        const rB = optics.thinFilm(440, 0, 1.0, nSub, layers).Ravg;
        gl.useProgram(program);
        if (locs.uRes) gl.uniform2f(locs.uRes, ctx.surface.width, ctx.surface.height);
        if (locs.uReflRgb) gl.uniform3f(locs.uReflRgb, rR, rG, rB);
        if (locs.uInterfaces) gl.uniform1f(locs.uInterfaces, p.interfaces);
        if (locs.uSunAngle) gl.uniform1f(locs.uSunAngle, p.sunAngle_deg);
        gl.drawArrays(gl.TRIANGLES, 0, 3);
        ctx.surface.end();
      }
      drawChart();
    },
    needsFrame() {
      return dirty;
    },
    onTheme(next: ThemeMode) {
      theme = next;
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
