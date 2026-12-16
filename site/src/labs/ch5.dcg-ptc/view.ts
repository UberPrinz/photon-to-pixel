import type { LabContext, LabFrame, LabView, ThemeMode } from '@ptp/lab-contract';
import { camera, data } from '@ptp/physics';
import { getGpuHub } from '../../runtime/gpu-hub';
import { createHiDpiCanvas2D, type HiDpiCanvas2D } from '../../runtime/canvas2d';
import { getPlotPalette } from '../shared/plot-theme';
import type { I18nKey } from '../../i18n/zh';
import { BASE_QE, buildEmvaSensor, DCG_SWITCH_ISO, type DcgPtcParams, type DcgPtcReadouts } from './manifest';

const VS = `
layout(location = 0) in vec2 aPos;
out vec2 vUv;
void main() {
  vUv = aPos * 0.5 + 0.5;
  gl_Position = vec4(aPos, 0.0, 1.0);
}
`;

// Uses @ptp/shader-kernels ptp_hash_shot_read_noise directly!
// Renders a 6-stop stepped calibration chart + low-light portrait swatch with genuine Poisson shot + read + thermal dark noise.
const FS = `
in vec2 vUv;
out vec4 fragColor;

uniform vec2 uRes;
uniform float uSignalE;
uniform float uReadNoiseE;
uniform float uDarkE;
uniform float uSatE;
uniform float uHighGain;

void main() {
  // Quantize to sensor-like macro pixels so individual shot/read noise grains read vividly
  vec2 cell = floor(vUv * vec2(150.0, 100.0));
  uint seed = uint(cell.x) * 1973u + uint(cell.y) * 9277u + 1337u;

  // Top 58%: 6-step exposure gradient patch (from 0.03x to 2.0x active photon flux)
  // Bottom 42%: Uniform low-light shadow inspection patch with fine edge target
  float localMult = 1.0;
  if (vUv.y > 0.42) {
    float stepIdx = floor(vUv.x * 6.0);
    localMult = pow(2.0, stepIdx - 2.5);
  } else {
    float bar = smoothstep(-0.08, 0.08, sin(vUv.x * 38.0)) * step(0.18, vUv.y) * step(vUv.y, 0.34);
    localMult = mix(0.28, 0.72, bar);
  }

  float meanE = uSignalE * localMult + uDarkE;
  float noisyE = ptp_hash_shot_read_noise(meanE, uReadNoiseE, seed);
  // Subtle thermal hot pixel specks at elevated dark current
  float hotRoll = ptp_noise_uniform(seed, 7u);
  if (uDarkE > 0.6 && hotRoll > 0.992) {
    noisyE += uDarkE * 18.0;
  }

  // Normalize display gain to show shadow noise clearly while flagging saturation clipping
  float dispNorm = clamp((noisyE - uDarkE * 0.25) / max(uSignalE * 1.4, 15.0), 0.0, 1.3);
  float clipped = step(uSatE, noisyE);

  // Subtle divider line between step wedge and shadow bar
  float divLine = 1.0 - smoothstep(0.004, 0.010, abs(vUv.y - 0.42));

  vec3 baseHue = uHighGain > 0.5 ? vec3(0.84, 0.93, 1.0) : vec3(0.98, 0.93, 0.84);
  vec3 linRgb = mix(baseHue * dispNorm, vec3(1.0, 0.24, 0.36), clipped);
  vec3 srgb = ptp_linearToSrgb(clamp(linRgb, 0.0, 1.0));
  srgb = mix(srgb, vec3(0.96, 0.65, 0.14), divLine * 0.75);
  fragColor = vec4(srgb, 1.0);
}
`;

export function createView(): LabView<DcgPtcParams, DcgPtcReadouts, I18nKey> {
  let ctx: LabContext<DcgPtcParams, DcgPtcReadouts, I18nKey> | null = null;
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
    program = hub.program('ch5.dcg-noise.v1', {
      vs: VS,
      fs: FS,
      libs: ['ink', 'camera'],
    });
    const gl = ctx.surface.gl;
    locs = {
      uRes: gl.getUniformLocation(program, 'uRes'),
      uSignalE: gl.getUniformLocation(program, 'uSignalE'),
      uReadNoiseE: gl.getUniformLocation(program, 'uReadNoiseE'),
      uDarkE: gl.getUniformLocation(program, 'uDarkE'),
      uSatE: gl.getUniformLocation(program, 'uSatE'),
      uHighGain: gl.getUniformLocation(program, 'uHighGain'),
    };
  };

  const drawPtcAndDcg = () => {
    if (!ctx || !c2d) return;
    const { ctx: g, width: W, height: H } = c2d;
    const pal = getPlotPalette(theme);
    const p = ctx.store.get();
    const isEn = ctx.locale === 'en';
    const { high, darkRate_e_s, sensor } = buildEmvaSensor(p);

    g.clearRect(0, 0, W, H);
    g.fillStyle = pal.bg;
    g.fillRect(0, 0, W, H);

    const padL = 36;
    const padR = 14;
    const pw = Math.max(80, W - padL - padR);

    // --- TOP HALF: LOG-LOG EMVA 1288 SNR CURVE (LCG vs HCG + OPERATING POINT) ---
    const topY = 26;
    const topH = Math.max(72, Math.round(H * 0.44));
    g.fillStyle = pal.text;
    g.font = '600 11px ui-monospace, SFMono-Regular, Menlo, monospace';
    g.textAlign = 'left';
    g.fillText(
      isEn ? 'EMVA 1288 LOG-LOG SNR(μ_p): LCG vs HCG' : 'EMVA 1288 双对数 SNR 曲线（LCG vs HCG）',
      12,
      17,
    );

    g.strokeStyle = pal.grid;
    g.strokeRect(padL, topY, pw, topH);

    // Log axes: photons 1..10^5 (log10 0..5), SNR 0..46 dB
    const xOfPh = (ph: number) => padL + (Math.log10(Math.max(1, ph)) / 5.0) * pw;
    const yOfDb = (db: number) => topY + topH - Math.max(0, Math.min(1, db / 48)) * (topH - 8) - 4;

    const lcgSensor: camera.EmvaSensor = {
      quantumEfficiency: BASE_QE,
      saturation_e: data.DCG_EMVA_MODES.low.saturation_e,
      readNoise_e: data.DCG_EMVA_MODES.low.readNoise_e,
      gain_DN_per_e: data.DCG_EMVA_MODES.low.gain_DN_per_e,
      darkCurrent_e_s: darkRate_e_s,
    };
    const hcgSensor: camera.EmvaSensor = {
      quantumEfficiency: BASE_QE,
      saturation_e: data.DCG_EMVA_MODES.high.saturation_e,
      readNoise_e: data.DCG_EMVA_MODES.high.readNoise_e,
      gain_DN_per_e: data.DCG_EMVA_MODES.high.gain_DN_per_e,
      darkCurrent_e_s: darkRate_e_s,
    };

    const plotSnr = (s: camera.EmvaSensor, col: string, active: boolean) => {
      g.beginPath();
      let started = false;
      for (let i = 0; i <= 70; i++) {
        const ph = 10 ** ((i / 70) * 5.0);
        if (ph > s.saturation_e / s.quantumEfficiency) break;
        const res = camera.emva1288(s, ph, p.exposure_s);
        const db = 20 * Math.log10(Math.max(0.5, res.temporalSnr));
        const x = xOfPh(ph);
        const y = yOfDb(db);
        if (!started) {
          g.moveTo(x, y);
          started = true;
        } else {
          g.lineTo(x, y);
        }
      }
      g.strokeStyle = col;
      g.lineWidth = active ? 2.4 : 1.3;
      g.globalAlpha = active ? 1.0 : 0.48;
      g.stroke();
      g.globalAlpha = 1.0;
    };

    plotSnr(lcgSensor, pal.amber, !high);
    plotSnr(hcgSensor, pal.cyan, high);

    // Active operating point dot
    const curEv = camera.emva1288(sensor, Math.min(p.photons, sensor.saturation_e / BASE_QE), p.exposure_s);
    const curDb = 20 * Math.log10(Math.max(0.5, curEv.temporalSnr));
    const px = xOfPh(p.photons);
    const py = yOfDb(curDb);
    g.fillStyle = high ? pal.cyan : pal.amber;
    g.beginPath();
    g.arc(px, py, 4.5, 0, Math.PI * 2);
    g.fill();

    g.fillStyle = pal.muted;
    g.font = '10px ui-monospace, SFMono-Regular, Menlo, monospace';
    g.textAlign = 'right';
    g.fillText('45dB', padL - 4, yOfDb(45) + 3);
    g.fillText('20dB', padL - 4, yOfDb(20) + 3);
    g.fillText('0dB', padL - 4, yOfDb(0));
    g.textAlign = 'left';
    g.fillStyle = pal.amber;
    g.fillText('LCG (50ke⁻)', padL + 6, topY + 13);
    g.fillStyle = pal.cyan;
    g.fillText('HCG (1.2e⁻)', padL + 84, topY + 13);

    // --- BOTTOM HALF: DUAL NATIVE ISO READ-NOISE CLIFF (ISO 100 .. 6400) ---
    const botY = topY + topH + 30;
    const botH = Math.max(58, H - botY - 22);
    g.fillStyle = pal.text;
    g.font = '600 11px ui-monospace, SFMono-Regular, Menlo, monospace';
    g.textAlign = 'left';
    g.fillText(
      high
        ? (isEn ? 'DCG SWITCHED: HCG MODE (C_FD = 2 fF)' : '已切入第二原生 ISO：HCG 模式（C_FD 骤降至 2 fF）')
        : (isEn ? 'DCG BASE: LCG MODE (C_FD = 8 fF, HIGH FWC)' : '第一原生区间：LCG 模式（C_FD = 8 fF 高满阱）'),
      12,
      botY - 8,
    );

    g.strokeStyle = pal.grid;
    g.strokeRect(padL, botY, pw, botH);

    // Log2 ISO axis (100 .. 6400 -> 6 stops)
    const xOfIso = (iso: number) => padL + (Math.log2(iso / 100) / 6.0) * pw;
    const yOfRn = (rn: number) => botY + botH - Math.min(1, rn / 4.2) * (botH - 8) - 4;

    // Step function cliff at ISO 640
    const xSw = xOfIso(DCG_SWITCH_ISO);
    g.strokeStyle = pal.emerald;
    g.lineWidth = 2.2;
    g.beginPath();
    g.moveTo(xOfIso(100), yOfRn(2.5));
    g.lineTo(xSw, yOfRn(2.5));
    g.lineTo(xSw, yOfRn(1.2));
    g.lineTo(xOfIso(6400), yOfRn(1.2));
    g.stroke();

    // Vertical switch marker
    g.save();
    g.setLineDash([3, 2]);
    g.strokeStyle = pal.crimson;
    g.beginPath();
    g.moveTo(xSw, botY);
    g.lineTo(xSw, botY + botH);
    g.stroke();
    g.restore();

    // Current ISO marker
    const curIx = xOfIso(p.iso);
    const curIy = yOfRn(sensor.readNoise_e);
    g.fillStyle = high ? pal.cyan : pal.amber;
    g.beginPath();
    g.arc(curIx, curIy, 4.5, 0, Math.PI * 2);
    g.fill();

    g.fillStyle = pal.muted;
    g.font = '10px ui-monospace, SFMono-Regular, Menlo, monospace';
    g.textAlign = 'center';
    for (const v of [100, 400, 640, 1600, 6400]) {
      g.fillText(`${v}`, xOfIso(v), botY + botH + 14);
    }
    g.textAlign = 'right';
    g.fillText('2.5e⁻', padL - 4, yOfRn(2.5) + 3);
    g.fillText('1.2e⁻', padL - 4, yOfRn(1.2) + 3);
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
      const { high, darkRate_e_s, sensor } = buildEmvaSensor(p);
      if (ctx.surface && program && ctx.surface.begin()) {
        const gl = ctx.surface.gl;
        gl.useProgram(program);
        if (locs.uRes) gl.uniform2f(locs.uRes, ctx.surface.width, ctx.surface.height);
        if (locs.uSignalE) gl.uniform1f(locs.uSignalE, p.photons * BASE_QE);
        if (locs.uReadNoiseE) gl.uniform1f(locs.uReadNoiseE, sensor.readNoise_e);
        if (locs.uDarkE) gl.uniform1f(locs.uDarkE, darkRate_e_s * p.exposure_s);
        if (locs.uSatE) gl.uniform1f(locs.uSatE, sensor.saturation_e);
        if (locs.uHighGain) gl.uniform1f(locs.uHighGain, high ? 1.0 : 0.0);
        gl.drawArrays(gl.TRIANGLES, 0, 3);
        ctx.surface.end();
      }
      drawPtcAndDcg();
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
