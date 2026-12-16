import type { LabContext, LabFrame, LabView, ThemeMode } from '@ptp/lab-contract';
import { optics } from '@ptp/physics';
import { getGpuHub } from '../../runtime/gpu-hub';
import { createHiDpiCanvas2D, type HiDpiCanvas2D } from '../../runtime/canvas2d';
import { getPlotPalette, xyzToSrgbCss } from '../shared/plot-theme';
import type { I18nKey } from '../../i18n/zh';
import { ledMixSpectrum, monoSpectrum, type ConesParams, type ConesReadouts } from './manifest';

const VS = `
layout(location = 0) in vec2 aPos;
out vec2 vUv;
void main() {
  vUv = aPos * 0.5 + 0.5;
  gl_Position = vec4(aPos, 0.0, 1.0);
}
`;

// Exact CIE 1931 xy horseshoe computed via @ptp/shader-kernels ptp_wavelength_to_xyz_wyman
const FS = `
in vec2 vUv;
out vec4 fragColor;

uniform vec2 uRes;
uniform vec2 uMonoXy;
uniform vec2 uMixXy;
uniform float uScotopic;

// Point-in-polygon check against 47-vertex CIE 1931 spectral locus (420..650 nm) from ptp_wavelength_to_xyz_wyman
float locusMask(vec2 p, out float minEdgeDist) {
  bool inside = false;
  minEdgeDist = 1e9;
  // Close cleanly from 650 nm back to 420 nm (Line of Purples) with zero Wyman tail kinks
  vec3 lastXyz = ptp_wavelength_to_xyz_wyman(650.0);
  vec2 prev = lastXyz.xy / max(1e-5, lastXyz.x + lastXyz.y + lastXyz.z);

  for (int i = 0; i <= 46; i++) {
    float nm = 420.0 + float(i) * 5.0;
    vec3 xyz = ptp_wavelength_to_xyz_wyman(nm);
    vec2 cur = xyz.xy / max(1e-5, xyz.x + xyz.y + xyz.z);

    // Distance to segment prev -> cur
    vec2 e = cur - prev;
    float t = clamp(dot(p - prev, e) / max(1e-8, dot(e, e)), 0.0, 1.0);
    minEdgeDist = min(minEdgeDist, length(p - (prev + e * t)));

    if (((cur.y > p.y) != (prev.y > p.y)) &&
        (p.x < (prev.x - cur.x) * (p.y - cur.y) / max(1e-6, abs(prev.y - cur.y)) * sign(prev.y - cur.y) + cur.x)) {
      inside = !inside;
    }
    prev = cur;
  }
  return inside ? 1.0 : 0.0;
}

vec3 xyToLinearSrgb(vec2 xy) {
  float Y = 1.0;
  float y = max(xy.y, 0.005);
  vec3 XYZ = vec3(xy.x * Y / y, Y, (1.0 - xy.x - xy.y) * Y / y);
  mat3 M = mat3(
     3.24096994, -0.96924364,  0.05563008,
    -1.53738318,  1.87596750, -0.20397696,
    -0.49861076,  0.04155506,  1.05697151
  );
  vec3 rgb = M * XYZ;
  rgb = max(rgb, vec3(0.0));
  float m = max(max(rgb.r, rgb.g), max(rgb.b, 1e-4));
  return rgb / m;
}

float sdSegment(vec2 p, vec2 a, vec2 b) {
  vec2 pa = p - a, ba = b - a;
  float h = clamp(dot(pa, ba) / max(1e-6, dot(ba, ba)), 0.0, 1.0);
  return length(pa - ba * h);
}

void main() {
  vec2 aspect = vec2(uRes.x / max(uRes.y, 1.0), 1.0);
  // Map canvas into CIE xy [0..0.78] x [0..0.88] centered neatly
  vec2 p = (vUv - vec2(0.5, 0.5)) * vec2(0.96, 0.96) * aspect + vec2(0.36, 0.42);
  float px = 0.96 / max(uRes.y, 1.0);

  float edgeDist = 0.0;
  float inside = locusMask(p, edgeDist);
  float aaInside = inside > 0.5
    ? smoothstep(-px * 1.2, px * 1.2, edgeDist)
    : 1.0 - smoothstep(0.0, px * 1.4, edgeDist);

  // sRGB gamut triangle (R, G, B primaries)
  vec2 pR = vec2(0.64, 0.33);
  vec2 pG = vec2(0.30, 0.60);
  vec2 pB = vec2(0.15, 0.06);
  float triD = min(sdSegment(p, pR, pG), min(sdSegment(p, pG, pB), sdSegment(p, pB, pR)));
  float triLine = 1.0 - smoothstep(px * 0.7, px * 1.8, triD);

  // Subtle coordinate grid
  vec2 grid = abs(fract(p * 10.0 + 0.5) - 0.5) / 10.0;
  float gridLine = (1.0 - smoothstep(0.0, px * 1.1, min(grid.x, grid.y)))
                 * step(0.0, p.x) * step(p.x, 0.8) * step(0.0, p.y) * step(p.y, 0.9);

  vec3 linRgb = xyToLinearSrgb(p);
  if (uScotopic > 0.5) {
    float lum = dot(linRgb, vec3(0.18, 0.65, 0.17));
    linRgb = mix(vec3(lum) * vec3(0.42, 0.68, 1.05), linRgb, 0.14);
  }

  vec4 body = vec4(0.0);
  if (uThemeParams.x > 0.5) {
    // Swiss Warm Paper: true chromatic sRGB over paper via inkFor (never inverted!)
    vec3 srgb = ptp_linearToSrgb(linRgb);
    vec3 paper = ptp_linearToSrgb(uPaper.rgb);
    vec3 seen = mix(paper, mix(srgb, paper, 0.08), aaInside);
    body = inkFor(seen, aaInside * 0.85) * aaInside;
  } else {
    vec3 srgb = ptp_linearToSrgb(linRgb * 0.92);
    body = vec4(srgb * aaInside, aaInside);
  }

  // Locus outline
  float locusStroke = 1.0 - smoothstep(px * 0.8, px * 2.1, edgeDist);
  vec3 strokeRgb = uThemeParams.x > 0.5 ? vec3(0.22, 0.20, 0.18) : vec3(0.86, 0.90, 0.96);
  vec4 outline = vec4(strokeRgb * locusStroke * 0.85, locusStroke * 0.85);

  vec3 triRgb = uThemeParams.x > 0.5 ? vec3(0.10, 0.10, 0.10) : vec3(0.98, 0.98, 1.0);
  vec4 triOverlay = vec4(triRgb * triLine * 0.65, triLine * 0.65);

  vec3 gridRgb = uThemeParams.x > 0.5 ? vec3(0.40, 0.36, 0.32) : vec3(0.45, 0.52, 0.64);
  vec4 gridOverlay = vec4(gridRgb * gridLine * 0.16, gridLine * 0.16);

  // Connecting line between Mono marker & RGB-Mix marker + rings
  float linkD = sdSegment(p, uMonoXy, uMixXy);
  float linkLine = (1.0 - smoothstep(px * 0.7, px * 1.6, linkD)) * 0.65;
  float dMono = length(p - uMonoXy);
  float dMix = length(p - uMixXy);
  float monoRing = 1.0 - smoothstep(0.015, 0.022, abs(dMono - 0.022));
  float mixDot = 1.0 - smoothstep(0.014, 0.019, dMix);

  vec3 monoCol = uThemeParams.x > 0.5 ? vec3(0.68, 0.32, 0.0) : vec3(0.98, 0.72, 0.20);
  vec3 mixCol = uThemeParams.x > 0.5 ? vec3(0.02, 0.42, 0.65) : vec3(0.25, 0.82, 1.0);

  vec4 markers = ptp_over(
    vec4(mixCol * mixDot, mixDot),
    ptp_over(
      vec4(monoCol * monoRing, monoRing),
      vec4(strokeRgb * linkLine, linkLine)
    )
  );

  vec4 comp = ptp_over(markers, ptp_over(triOverlay, ptp_over(outline, ptp_over(body, gridOverlay))));
  fragColor = ptp_ditherPremul(comp, 0.0);
}
`;

export function createView(): LabView<ConesParams, ConesReadouts, I18nKey> {
  let ctx: LabContext<ConesParams, ConesReadouts, I18nKey> | null = null;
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
    program = hub.program('ch1.cie-horseshoe.v1', {
      vs: VS,
      fs: FS,
      libs: ['ink', 'optics'],
    });
    const gl = ctx.surface.gl;
    locs = {
      uRes: gl.getUniformLocation(program, 'uRes'),
      uMonoXy: gl.getUniformLocation(program, 'uMonoXy'),
      uMixXy: gl.getUniformLocation(program, 'uMixXy'),
      uScotopic: gl.getUniformLocation(program, 'uScotopic'),
    };
  };

  const drawCups = () => {
    if (!ctx || !c2d) return;
    const { ctx: g, width: W, height: H } = c2d;
    const pal = getPlotPalette(theme);
    const p = ctx.store.get();
    const isEn = ctx.locale === 'en';

    g.clearRect(0, 0, W, H);
    g.fillStyle = pal.bg;
    g.fillRect(0, 0, W, H);

    const monoLms = optics.spectrumToLms((nm) => monoSpectrum(p.wavelength_nm, nm));
    const mixLms = optics.spectrumToLms((nm) => ledMixSpectrum(p.redMix, p.greenMix, p.blueMix, nm));
    const mMax = Math.max(1e-6, ...monoLms);
    const xMax = Math.max(1e-6, ...mixLms);

    const monoCss = xyzToSrgbCss(optics.spectrumToXyz((nm) => monoSpectrum(p.wavelength_nm, nm)), 1.0);
    const mixCss = xyzToSrgbCss(optics.spectrumToXyz((nm) => ledMixSpectrum(p.redMix, p.greenMix, p.blueMix, nm)), 1.0);

    // Header
    g.fillStyle = pal.text;
    g.font = '600 11px ui-monospace, SFMono-Regular, Menlo, monospace';
    g.textAlign = 'left';
    g.fillText(isEn ? 'L / M / S CONE METAMER CUPS' : 'L / M / S 三锥液面量杯', 14, 22);

    // Dual perceived color comparison pills
    const pillY = 34;
    const pillW = Math.max(60, (W - 42) / 2);
    g.fillStyle = monoCss;
    g.fillRect(14, pillY, pillW, 24);
    g.strokeStyle = pal.amber;
    g.lineWidth = 1.5;
    g.strokeRect(14, pillY, pillW, 24);

    g.fillStyle = mixCss;
    g.fillRect(28 + pillW, pillY, pillW, 24);
    g.strokeStyle = pal.cyan;
    g.strokeRect(28 + pillW, pillY, pillW, 24);

    g.fillStyle = pal.muted;
    g.font = '10px ui-monospace, SFMono-Regular, Menlo, monospace';
    g.fillText(isEn ? `MONO ${p.wavelength_nm} nm` : `单色 ${p.wavelength_nm} nm`, 14, pillY + 37);
    g.fillText(isEn ? 'R+G+B LED MIX' : '三原色混合光', 28 + pillW, pillY + 37);

    // 3 paired L / M / S bar cups
    const barTop = pillY + 54;
    const barH = Math.max(60, H - barTop - 38);
    const groupW = (W - 28) / 3;
    const labels = ['L (559)', 'M (530)', 'S (421)'];
    const colors = [pal.crimson, pal.emerald, pal.cyan];

    for (let i = 0; i < 3; i++) {
      const gx = 14 + i * groupW;
      const bw = Math.min(26, groupW * 0.34);
      const cx = gx + groupW * 0.5;
      const vMono = monoLms[i]! / mMax;
      const vMix = mixLms[i]! / xMax;

      // Cup containers
      g.fillStyle = pal.panel;
      g.fillRect(cx - bw - 3, barTop, bw, barH);
      g.fillRect(cx + 3, barTop, bw, barH);

      // Liquid levels
      const hMono = Math.max(2, vMono * (barH - 4));
      const hMix = Math.max(2, vMix * (barH - 4));
      g.fillStyle = colors[i]!;
      g.globalAlpha = 0.55;
      g.fillRect(cx - bw - 2, barTop + barH - hMono, bw - 2, hMono);
      g.globalAlpha = 0.95;
      g.fillRect(cx + 4, barTop + barH - hMix, bw - 2, hMix);
      g.globalAlpha = 1;

      g.strokeStyle = pal.axis;
      g.lineWidth = 1;
      g.strokeRect(cx - bw - 3, barTop, bw, barH);
      g.strokeRect(cx + 3, barTop, bw, barH);

      g.fillStyle = pal.text;
      g.textAlign = 'center';
      g.font = '600 10px ui-monospace, SFMono-Regular, Menlo, monospace';
      g.fillText(labels[i]!, cx, barTop + barH + 15);
      g.fillStyle = pal.muted;
      g.font = '9px ui-monospace, SFMono-Regular, Menlo, monospace';
      g.fillText(isEn ? 'Mono | Mix' : '单色 | 混合', cx, barTop + barH + 28);
    }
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
        const monoXy = optics.xyzToXy(optics.spectrumToXyz((nm) => monoSpectrum(p.wavelength_nm, nm)));
        const mixXy = optics.xyzToXy(optics.spectrumToXyz((nm) => ledMixSpectrum(p.redMix, p.greenMix, p.blueMix, nm)));
        gl.useProgram(program);
        if (locs.uRes) gl.uniform2f(locs.uRes, ctx.surface.width, ctx.surface.height);
        if (locs.uMonoXy) gl.uniform2f(locs.uMonoXy, monoXy[0], monoXy[1]);
        if (locs.uMixXy) gl.uniform2f(locs.uMixXy, mixXy[0], mixXy[1]);
        if (locs.uScotopic) gl.uniform1f(locs.uScotopic, p.vision === 'scotopic' ? 1.0 : 0.0);
        gl.drawArrays(gl.TRIANGLES, 0, 3);
        ctx.surface.end();
      }
      drawCups();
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
