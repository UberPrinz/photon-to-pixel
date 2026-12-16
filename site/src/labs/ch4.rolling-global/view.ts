import type { LabContext, LabFrame, LabView, ThemeMode } from '@ptp/lab-contract';
import { camera } from '@ptp/physics';
import { getGpuHub } from '../../runtime/gpu-hub';
import { createHiDpiCanvas2D, type HiDpiCanvas2D } from '../../runtime/canvas2d';
import { getPlotPalette } from '../shared/plot-theme';
import type { I18nKey } from '../../i18n/zh';
import { READOUT_MS, type RollingParams, type RollingReadouts } from './manifest';

const VS = `
layout(location = 0) in vec2 aPos;
out vec2 vUv;
void main() {
  vUv = aPos * 0.5 + 0.5;
  gl_Position = vec4(aPos, 0.0, 1.0);
}
`;

// Uses @ptp/shader-kernels ptp_sinusoidal_flicker directly!
// Renders a high-speed 3-blade spinning propeller (left) & passing vertical poles (right)
// warped strictly by rowStart_s = (1 - vUv.y) * uScanS and modulated by AC 100Hz or 240Hz PWM flicker.
const FS = `
in vec2 vUv;
out vec4 fragColor;

uniform vec2 uRes;
uniform float uScanS;
uniform float uSpeedMmS;
uniform float uExpS;
uniform float uFlickerMode; // 0=off, 1=100Hz sine, 2=240Hz PWM

float pwmAverage(float rowStart, float expS, float freq, float duty) {
  float start = rowStart * freq;
  float cyc = expS * freq;
  float frac = start - floor(start);
  float endP = frac + cyc;
  float c1 = floor(endP) * duty + min(endP - floor(endP), duty);
  float c0 = min(frac, duty);
  return cyc < 1e-5 ? (frac < duty ? 1.0 : 0.0) : (c1 - c0) / cyc;
}

void main() {
  // Top-to-bottom electronic scan row start time
  float rowFrac = 1.0 - vUv.y;
  float rowStartS = rowFrac * uScanS;

  vec2 aspect = vec2(uRes.x / max(uRes.y, 1.0), 1.0);
  vec2 p = (vUv - 0.5) * 2.0 * aspect;

  // 1) Left side: 3-blade high-speed propeller centered at (-0.52, 0.0)
  vec2 propP = p - vec2(-0.52, 0.0);
  float pr = length(propP);
  float omega = uSpeedMmS * 0.62; // angular velocity proportional to motion slider
  float theta = atan(propP.y, propP.x) - omega * rowStartS - 0.35;
  float bladeWave = cos(3.0 * theta);
  float bladeWidth = mix(0.92, 0.975, smoothstep(0.08, 0.65, pr));
  float bladeMask = smoothstep(bladeWidth - 0.02, bladeWidth + 0.015, bladeWave)
    * smoothstep(0.07, 0.11, pr)
    * (1.0 - smoothstep(0.68, 0.72, pr));
  float hubMask = 1.0 - smoothstep(0.11, 0.13, pr);

  // 2) Right side: Passing vertical fence poles translating at uSpeedMmS over 24mm sensor height
  float shiftNorm = (uSpeedMmS * rowStartS) / 24.0;
  vec2 poleP = vec2(p.x - shiftNorm * 1.45, p.y);
  float inRight = smoothstep(0.12, 0.16, p.x);
  float poleCell = abs(fract((poleP.x - 0.18) * 2.4) - 0.5);
  float poleMask = (1.0 - smoothstep(0.075, 0.095, poleCell)) * inRight * (1.0 - smoothstep(0.76, 0.80, abs(p.y)));
  // Subtle reference plumb lines (true vertical)
  float refCell = abs(fract((p.x - 0.18) * 2.4) - 0.5);
  float refLine = (1.0 - smoothstep(0.008, 0.014, refCell)) * inRight * 0.22;

  // Illumination flicker modulation via ptp_sinusoidal_flicker or PWM integration
  float lightMod = 1.0;
  if (uFlickerMode > 0.5 && uFlickerMode < 1.5) {
    lightMod = ptp_sinusoidal_flicker(rowStartS, uExpS, 100.0, 0.78, 0.0);
  } else if (uFlickerMode >= 1.5) {
    lightMod = 0.22 + 1.56 * pwmAverage(rowStartS, uExpS, 240.0, 0.35);
  }

  float bgBackdrop = 0.24 * lightMod;
  vec3 propCol = vec3(0.28, 0.80, 1.0) * (bladeMask * 1.25 + hubMask * 0.95);
  vec3 poleCol = vec3(1.0, 0.72, 0.24) * poleMask * 1.25;
  vec3 plumbCol = vec3(0.56, 0.66, 0.80) * refLine;
  vec3 rad = (vec3(0.78, 0.82, 0.90) * bgBackdrop + propCol + poleCol) * lightMod + plumbCol;

  vec2 edge = smoothstep(vec2(0.0), vec2(0.04), vUv) * smoothstep(vec2(0.0), vec2(0.04), 1.0 - vUv);
  fragColor = ptp_present(rad * edge.x * edge.y, 0.0);
}
`;

export function createView(): LabView<RollingParams, RollingReadouts, I18nKey> {
  let ctx: LabContext<RollingParams, RollingReadouts, I18nKey> | null = null;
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
    program = hub.program('ch4.rolling-shutter.v1', {
      vs: VS,
      fs: FS,
      libs: ['ink', 'camera'],
    });
    const gl = ctx.surface.gl;
    locs = {
      uRes: gl.getUniformLocation(program, 'uRes'),
      uScanS: gl.getUniformLocation(program, 'uScanS'),
      uSpeedMmS: gl.getUniformLocation(program, 'uSpeedMmS'),
      uExpS: gl.getUniformLocation(program, 'uExpS'),
      uFlickerMode: gl.getUniformLocation(program, 'uFlickerMode'),
    };
  };

  const drawTimingPlot = () => {
    if (!ctx || !c2d) return;
    const { ctx: g, width: W, height: H } = c2d;
    const pal = getPlotPalette(theme);
    const p = ctx.store.get();
    const isEn = ctx.locale === 'en';
    const scanMs = READOUT_MS[p.sensorType];

    g.clearRect(0, 0, W, H);
    g.fillStyle = pal.bg;
    g.fillRect(0, 0, W, H);

    const padL = 36;
    const padR = 14;
    const padT = 28;
    const padB = 34;
    const pw = Math.max(80, W - padL - padR);
    const ph = Math.max(80, H - padT - padB);

    g.fillStyle = pal.text;
    g.font = '600 11px ui-monospace, SFMono-Regular, Menlo, monospace';
    g.textAlign = 'left';
    g.fillText(
      isEn ? 'ROW-BY-ROW EXPOSURE WATERFALL & FLICKER' : '逐行曝光时序瀑布图与频闪积分',
      12,
      18,
    );

    const maxT = 80; // ms axis
    const xOfT = (t: number) => padL + Math.min(1, t / maxT) * pw;
    const yOfRow = (f: number) => padT + f * ph;

    // Flicker illumination backdrop stripes along time axis
    if (p.flickerMode !== 'off') {
      const freq = p.flickerMode === 'ac50' ? 100 : 240;
      for (let i = 0; i < pw; i += 2) {
        const tS = ((i / pw) * maxT) / 1000;
        const val = p.flickerMode === 'ac50'
          ? 0.5 + 0.5 * Math.cos(2 * Math.PI * freq * tS)
          : ((tS * freq) % 1) < 0.35 ? 1 : 0;
        g.fillStyle = theme === 'light'
          ? `rgba(168, 82, 0, ${(val * 0.14).toFixed(3)})`
          : `rgba(245, 166, 35, ${(val * 0.16).toFixed(3)})`;
        g.fillRect(padL + i, padT, 2, ph);
      }
    }

    g.strokeStyle = pal.grid;
    g.strokeRect(padL, padT, pw, ph);

    // Draw 16 sample sensor rows showing reset -> exposure -> readout window
    const rows = 16;
    for (let i = 0; i < rows; i++) {
      const frac = i / (rows - 1);
      const win = camera.scanExposure_s(frac, scanMs / 1000, p.exposure_ms / 1000);
      const x0 = xOfT(win.start_s * 1000);
      const x1 = xOfT(win.end_s * 1000);
      const y = yOfRow(frac);
      g.strokeStyle = p.sensorType === 'global' ? pal.emerald : pal.cyan;
      g.lineWidth = Math.max(2.5, (ph / rows) * 0.52);
      g.beginPath();
      g.moveTo(x0, y);
      g.lineTo(Math.max(x0 + 2, x1), y);
      g.stroke();
    }

    // Labels
    g.fillStyle = pal.muted;
    g.font = '10px ui-monospace, SFMono-Regular, Menlo, monospace';
    g.textAlign = 'right';
    g.fillText('Row 0', padL - 5, padT + 8);
    g.fillText('Mid', padL - 5, padT + ph * 0.5 + 3);
    g.fillText('4000', padL - 5, padT + ph);

    g.textAlign = 'center';
    for (const ms of [0, 20, 40, 60, 80]) {
      g.fillText(`${ms}ms`, xOfT(ms), padT + ph + 14);
    }

    g.textAlign = 'left';
    const isSyncSafe = p.flickerMode === 'ac50' && Math.abs((p.exposure_ms % 10) < 0.05 ? 0 : p.exposure_ms % 10) < 0.1;
    g.fillStyle = p.sensorType === 'global' || isSyncSafe ? pal.emerald : pal.amber;
    g.fillText(
      p.sensorType === 'global'
        ? (isEn ? '✓ Global latch: all 4000 rows simultaneous' : '✓ 全局锁存：4000 行同步曝光，零果冻零横条')
        : isSyncSafe
          ? (isEn ? '✓ 10 ms (1/100s) exact 1-cycle cancel!' : '✓ 10 ms (1/100 s) 整周期积分：频闪精确归零！')
          : (isEn ? 'Tip: set t_exp = 10 ms to zero 100 Hz bands' : '提示：将单行曝光调至 10 ms 可精准消除 100 Hz 条纹'),
      padL,
      padT + ph + 28,
    );
  };

  return {
    mount(labCtx) {
      ctx = labCtx;
      theme = labCtx.theme;
      compile();
      const glCanvas = ctx.root.querySelector<HTMLCanvasElement>('[data-lab-canvas]');
      const c2dCanvas = ctx.root.querySelector<HTMLCanvasElement>('[data-lab-c2d]');
      if (c2dCanvas) c2d = createHiDpiCanvas2D(c2dCanvas, 2);

      const sync = () => {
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
        resizeObs = new ResizeObserver(sync);
        if (glCanvas) resizeObs.observe(glCanvas);
        if (c2dCanvas) resizeObs.observe(c2dCanvas);
      }
      sync();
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
        gl.useProgram(program);
        const scanS = READOUT_MS[p.sensorType] / 1000;
        const fMode = p.flickerMode === 'off' ? 0 : p.flickerMode === 'ac50' ? 1 : 2;
        if (locs.uRes) gl.uniform2f(locs.uRes, ctx.surface.width, ctx.surface.height);
        if (locs.uScanS) gl.uniform1f(locs.uScanS, scanS);
        if (locs.uSpeedMmS) gl.uniform1f(locs.uSpeedMmS, p.motionSpeed_mm_s);
        if (locs.uExpS) gl.uniform1f(locs.uExpS, p.exposure_ms / 1000);
        if (locs.uFlickerMode) gl.uniform1f(locs.uFlickerMode, fMode);
        gl.drawArrays(gl.TRIANGLES, 0, 3);
        ctx.surface.end();
      }
      drawTimingPlot();
      dirty = false;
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
