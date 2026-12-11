import type { LabContext, LabFrame, LabView, ThemeMode } from '@ptp/lab-contract';
import { optics } from '@ptp/physics';
import { getGpuHub } from '../../runtime/gpu-hub';
import { createHiDpiCanvas2D, type HiDpiCanvas2D } from '../../runtime/canvas2d';
import { getPlotPalette } from '../shared/plot-theme';
import type { I18nKey } from '../../i18n/zh';
import type { AiryMtfParams, AiryMtfReadouts } from './manifest';

const VERTEX_SHADER = `
layout(location = 0) in vec2 aPos;
out vec2 vUv;
void main() {
  vUv = aPos * 0.5 + 0.5;
  gl_Position = vec4(aPos, 0.0, 1.0);
}
`;

// Uses @ptp/shader-kernels precomputed ptp_airy_lut & ptp_wavelength_to_xyz_wyman!
const AIRY_LUT_SIZE = 256;
const AIRY_MAX_RADIUS_X = 32.0;

const FRAGMENT_SHADER = `
in vec2 vUv;
out vec4 fragColor;

uniform vec2 uRes;
uniform float uWavelength;
uniform float uFNumber;
uniform float uPitchUm;
uniform float uPair;
uniform highp sampler2D uAiryLut;

vec3 spectralLinearRgb(float nm) {
  vec3 xyz = ptp_wavelength_to_xyz_wyman(nm);
  mat3 M = mat3(
     3.24096994, -0.96924364,  0.05563008,
    -1.53738318,  1.87596750, -0.20397696,
    -0.49861076,  0.04155506,  1.05697151
  );
  vec3 rgb = max(M * xyz, vec3(0.01));
  float mx = max(max(rgb.r, rgb.g), max(rgb.b, 1e-4));
  return rgb / mx;
}

float airyAt(vec2 p_um, float lambda_nm, float N) {
  float phase = 3.141592653589793 * length(p_um) * 1000.0 / max(lambda_nm * N, 1.0);
  return ptp_airy_lut(uAiryLut, phase, 32.0);
}

void main() {
  vec2 aspect = vec2(uRes.x / max(uRes.y, 1.0), 1.0);
  vec2 p_um = (vUv - 0.5) * 32.0 * aspect;
  float r1_um = 1.21966989 * (uWavelength * 0.001) * uFNumber;

  float I = 0.0;
  if (uPair > 0.5) {
    I = airyAt(p_um - vec2(r1_um * 0.5, 0.0), uWavelength, uFNumber)
      + airyAt(p_um + vec2(r1_um * 0.5, 0.0), uWavelength, uFNumber);
  } else {
    I = airyAt(p_um, uWavelength, uFNumber);
  }

  float exposure = 2.6;
  float ringLift = uThemeParams.x > 0.5
    ? pow(max(I, 0.0), 0.36) * 0.45 * exposure
    : pow(max(I, 0.0), 0.42) * 0.24 * exposure;
  float fieldVal = I * exposure + ringLift;

  // Sensor pixel pitch grid overlay
  vec2 grid = abs(fract((p_um / max(uPitchUm, 0.5)) + 0.5) - 0.5) * max(uPitchUm, 0.5);
  float pxUm = 32.0 / max(uRes.y, 1.0);
  float gridLine = 1.0 - smoothstep(0.0, pxUm * 1.15, min(grid.x, grid.y));
  float ringMark = (1.0 - smoothstep(0.0, pxUm * 1.4, abs(length(p_um) - r1_um))) * (1.0 - uPair * 0.7);

  vec2 edge = smoothstep(vec2(0.0), vec2(0.06), vUv) * smoothstep(vec2(0.0), vec2(0.06), 1.0 - vUv);
  vec3 spec = spectralLinearRgb(uWavelength);
  vec4 optical = ptp_present(spec * fieldVal * edge.x * edge.y, 0.0);

  vec3 guideCol = uThemeParams.x > 0.5 ? vec3(0.32, 0.29, 0.25) : vec3(0.55, 0.62, 0.74);
  float ga = gridLine * 0.18;
  vec3 ringCol = uThemeParams.x > 0.5 ? vec3(0.66, 0.32, 0.0) : vec3(0.96, 0.65, 0.14);
  float ra = ringMark * 0.6;

  fragColor = ptp_over(vec4(ringCol * ra, ra), ptp_over(optical, vec4(guideCol * ga, ga)));
}
`;

export function createView(): LabView<AiryMtfParams, AiryMtfReadouts, I18nKey> {
  let ctx: LabContext<AiryMtfParams, AiryMtfReadouts, I18nKey> | null = null;
  let program: WebGLProgram | null = null;
  let airyLutTex: WebGLTexture | null = null;
  let locs: Record<string, WebGLUniformLocation | null> = {};
  let c2d: HiDpiCanvas2D | null = null;
  let theme: ThemeMode = 'dark';
  let dirty = true;
  let unsubscribe: (() => void) | null = null;
  let resizeObs: ResizeObserver | null = null;

  const airyLutData = optics.buildAiryLut1D(AIRY_LUT_SIZE, AIRY_MAX_RADIUS_X);

  const compile = () => {
    if (!ctx?.surface) return;
    const hub = getGpuHub();
    program = hub.program('ch2.airy-kernel.v3', {
      vs: VERTEX_SHADER,
      fs: FRAGMENT_SHADER,
      libs: ['ink', 'optics'],
    });
    airyLutTex = hub.texture('ch2.airy-mtf', {
      key: 'airy-lut-1d',
      width: AIRY_LUT_SIZE,
      height: 1,
      format: 'r32f',
      recipe: (gl, tex, eff) => {
        gl.bindTexture(gl.TEXTURE_2D, tex);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
        if (eff === 'r32f') {
          gl.pixelStorei(gl.UNPACK_ALIGNMENT, 4);
          gl.texImage2D(gl.TEXTURE_2D, 0, gl.R32F, AIRY_LUT_SIZE, 1, 0, gl.RED, gl.FLOAT, airyLutData);
        } else {
          const u8 = new Uint8Array(airyLutData.length);
          for (let i = 0; i < airyLutData.length; i += 1) {
            u8[i] = Math.max(0, Math.min(255, Math.round(airyLutData[i]! * 255)));
          }
          gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
          gl.texImage2D(gl.TEXTURE_2D, 0, gl.R8, AIRY_LUT_SIZE, 1, 0, gl.RED, gl.UNSIGNED_BYTE, u8);
        }
        gl.bindTexture(gl.TEXTURE_2D, null);
      },
    });
    const gl = ctx.surface.gl;
    locs = {
      uRes: gl.getUniformLocation(program, 'uRes'),
      uWavelength: gl.getUniformLocation(program, 'uWavelength'),
      uFNumber: gl.getUniformLocation(program, 'uFNumber'),
      uPitchUm: gl.getUniformLocation(program, 'uPitchUm'),
      uPair: gl.getUniformLocation(program, 'uPair'),
      uAiryLut: gl.getUniformLocation(program, 'uAiryLut'),
    };
  };

  const drawMtfChart = () => {
    if (!ctx || !c2d) return;
    const { ctx: g, width: W, height: H } = c2d;
    const pal = getPlotPalette(theme);
    const p = ctx.store.get();
    const isEn = ctx.locale === 'en';

    g.clearRect(0, 0, W, H);
    g.fillStyle = pal.bg;
    g.fillRect(0, 0, W, H);

    const padL = 38;
    const padR = 14;
    const padT = 30;
    const padB = 34;
    const pw = Math.max(80, W - padL - padR);
    const ph = Math.max(80, H - padT - padB);

    g.fillStyle = pal.text;
    g.font = '600 11px ui-monospace, SFMono-Regular, Menlo, monospace';
    g.textAlign = 'left';
    g.fillText(isEn ? 'DIFFRACTION & REAL MTF(ν) · lp/mm' : '衍射极限 vs 真实镜头 MTF(ν)', 12, 18);

    const maxFreq = 160;
    const xOfF = (f: number) => padL + (f / maxFreq) * pw;
    const yOfM = (m: number) => padT + ph - Math.max(0, Math.min(1, m)) * ph;

    // Grid
    g.strokeStyle = pal.grid;
    g.fillStyle = pal.muted;
    g.font = '10px ui-monospace, SFMono-Regular, Menlo, monospace';
    g.textAlign = 'right';
    for (let i = 0; i <= 4; i++) {
      const y = padT + (ph * i) / 4;
      g.beginPath();
      g.moveTo(padL, y);
      g.lineTo(padL + pw, y);
      g.stroke();
      g.fillText(`${((4 - i) * 25)}%`, padL - 5, y + 3);
    }

    // Sensor Nyquist frequency vertical marker: f_nyq = 500 / pitch_um (lp/mm)
    const fNyq = 500 / p.pitch_um;
    if (fNyq <= maxFreq) {
      const nx = xOfF(fNyq);
      g.save();
      g.setLineDash([3, 3]);
      g.strokeStyle = pal.crimson;
      g.beginPath();
      g.moveTo(nx, padT);
      g.lineTo(nx, padT + ph);
      g.stroke();
      g.restore();
      g.fillStyle = pal.crimson;
      g.textAlign = 'center';
      g.fillText(`Nyq ${fNyq.toFixed(0)}`, nx, padT + 12);
    }

    // Curve 1: Diffraction-limited MTF (solid cyan)
    g.beginPath();
    for (let i = 0; i <= 80; i++) {
      const f = (i / 80) * maxFreq;
      const m = optics.diffractionMtf(f, p.wavelength_nm, p.fNumber);
      const x = xOfF(f);
      const y = yOfM(m);
      if (i === 0) g.moveTo(x, y);
      else g.lineTo(x, y);
    }
    g.strokeStyle = pal.cyan;
    g.lineWidth = 2.0;
    g.stroke();

    // Curve 2: Realistic lens MTF combining wide-open spherical aberration (~1/N^2) × diffraction MTF
    const aberrSigma_mm = 0.022 / (p.fNumber * p.fNumber);
    g.beginPath();
    for (let i = 0; i <= 80; i++) {
      const f = (i / 80) * maxFreq;
      const mDiff = optics.diffractionMtf(f, p.wavelength_nm, p.fNumber);
      const mAberr = Math.exp(-2 * (Math.PI * aberrSigma_mm * f) ** 2);
      const x = xOfF(f);
      const y = yOfM(mDiff * mAberr);
      if (i === 0) g.moveTo(x, y);
      else g.lineTo(x, y);
    }
    g.strokeStyle = pal.amber;
    g.lineWidth = 2.2;
    g.stroke();

    // Highlight 10 / 30 / 40 lp/mm Canon/Zeiss reference markers
    for (const refF of [10, 30, 40]) {
      const m = optics.diffractionMtf(refF, p.wavelength_nm, p.fNumber)
        * Math.exp(-2 * (Math.PI * aberrSigma_mm * refF) ** 2);
      g.fillStyle = pal.amber;
      g.beginPath();
      g.arc(xOfF(refF), yOfM(m), 3.2, 0, Math.PI * 2);
      g.fill();
    }

    g.fillStyle = pal.muted;
    g.textAlign = 'center';
    for (const f of [0, 40, 80, 120, 160]) {
      g.fillText(`${f}`, xOfF(f), padT + ph + 16);
    }
    g.textAlign = 'left';
    g.fillStyle = pal.cyan;
    g.fillText(isEn ? 'Ideal Diff' : '理想衍射', padL + 6, padT + ph - 20);
    g.fillStyle = pal.amber;
    g.fillText(isEn ? 'Real Lens (Sweet f/5.6)' : '含像差实测 (甜点 f/5.6)', padL + 6, padT + ph - 6);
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
          const rect = glCanvas.getBoundingClientRect();
          if (rect.width > 0 && rect.height > 0) ctx.surface.resize(rect.width, rect.height);
        }
        if (c2dCanvas && c2d) {
          const rect = c2dCanvas.getBoundingClientRect();
          if (rect.width > 0 && rect.height > 0) c2d.resize(rect.width, rect.height, 2);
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
      if (ctx.surface && program && airyLutTex && ctx.surface.begin()) {
        const gl = ctx.surface.gl;
        gl.useProgram(program);
        gl.activeTexture(gl.TEXTURE0);
        gl.bindTexture(gl.TEXTURE_2D, airyLutTex);
        if (locs.uAiryLut) gl.uniform1i(locs.uAiryLut, 0);
        if (locs.uRes) gl.uniform2f(locs.uRes, ctx.surface.width, ctx.surface.height);
        if (locs.uWavelength) gl.uniform1f(locs.uWavelength, p.wavelength_nm);
        if (locs.uFNumber) gl.uniform1f(locs.uFNumber, p.fNumber);
        if (locs.uPitchUm) gl.uniform1f(locs.uPitchUm, p.pitch_um);
        if (locs.uPair) gl.uniform1f(locs.uPair, p.mode === 'pair' ? 1.0 : 0.0);
        gl.drawArrays(gl.TRIANGLES, 0, 3);
        ctx.surface.end();
      }
      drawMtfChart();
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
      airyLutTex = null;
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
      airyLutTex = null;
      c2d = null;
      ctx = null;
    },
  };
}
