import type { LabContext, LabFrame, LabView, ThemeMode } from '@ptp/lab-contract';
import { isp, patterns } from '@ptp/physics';
import { getGpuHub } from '../../runtime/gpu-hub';
import { createHiDpiCanvas2D, type HiDpiCanvas2D } from '../../runtime/canvas2d';
import { getPlotPalette } from '../shared/plot-theme';
import type { I18nKey } from '../../i18n/zh';
import type { DemosaicArenaParams, DemosaicArenaReadouts, DemosaicTarget } from './manifest';

const TEX_SIZE = 192;
const FFT_SIZE = 128;

const VS = `
layout(location = 0) in vec2 aPos;
out vec2 vUv;
void main() {
  vUv = aPos * 0.5 + 0.5;
  gl_Position = vec4(aPos, 0.0, 1.0);
}
`;

// Uses @ptp/shader-kernels ptp_malvar_demosaic directly alongside Nearest, Bilinear, and Hamilton-Adams CPU texture!
const FS = `
in vec2 vUv;
out vec4 fragColor;

uniform vec2 uRes;
uniform highp sampler2D uRawTex;
uniform highp sampler2D uHaTex;
uniform int uMethod;
uniform float uSplit;
uniform float uZoom;

ivec2 refPx(ivec2 p, ivec2 sz) {
  return ivec2(ptp_malvar_reflect(p.x, sz.x), ptp_malvar_reflect(p.y, sz.y));
}

float rawAt(ivec2 p, ivec2 sz) {
  return texelFetch(uRawTex, refPx(p, sz), 0).r;
}

vec3 demosaicNearest(ivec2 px, ivec2 sz) {
  ivec2 b = ivec2(px.x & ~1, px.y & ~1);
  float r = rawAt(b, sz);
  float g = ((px.x ^ px.y) & 1) == 1 ? rawAt(px, sz) : rawAt(b + ivec2(1, 0), sz);
  float bl = rawAt(b + ivec2(1, 1), sz);
  return vec3(r, g, bl);
}

vec3 demosaicBilinear(ivec2 px, ivec2 sz) {
  int phase = 2 * (px.y & 1) + (px.x & 1);
  float c = rawAt(px, sz);
  float h = 0.5 * (rawAt(px + ivec2(-1, 0), sz) + rawAt(px + ivec2(1, 0), sz));
  float v = 0.5 * (rawAt(px + ivec2(0, -1), sz) + rawAt(px + ivec2(0, 1), sz));
  float d = 0.25 * (
    rawAt(px + ivec2(-1, -1), sz) + rawAt(px + ivec2(1, -1), sz) +
    rawAt(px + ivec2(-1, 1), sz) + rawAt(px + ivec2(1, 1), sz)
  );
  if (phase == 0) return vec3(c, 0.5 * (h + v), d);
  if (phase == 1) return vec3(h, c, v);
  if (phase == 2) return vec3(v, c, h);
  return vec3(d, 0.5 * (h + v), c);
}

vec3 evalMethod(ivec2 px, ivec2 sz, int m) {
  if (m == 0) return demosaicNearest(px, sz);
  if (m == 1) return demosaicBilinear(px, sz);
  if (m == 2) return ptp_malvar_demosaic(uRawTex, px);
  return texelFetch(uHaTex, clamp(px, ivec2(0), sz - 1), 0).rgb;
}

void main() {
  ivec2 sz = textureSize(uRawTex, 0);
  // Flip Y so top-left is (0,0)
  vec2 uv = vec2(vUv.x, 1.0 - vUv.y);
  ivec2 px = clamp(ivec2(floor(uv * vec2(sz))), ivec2(0), sz - 1);

  vec3 lin;
  if (vUv.x < uSplit) {
    // Left side: Raw Bayer RGGB color-coded mosaic so user sees the 1-channel CFA directly
    int phase = 2 * (px.y & 1) + (px.x & 1);
    float val = rawAt(px, sz);
    lin = phase == 0 ? vec3(val, 0.0, 0.0) : (phase == 3 ? vec3(0.0, 0.0, val) : vec3(0.0, val, 0.0));
  } else {
    lin = evalMethod(px, sz, uMethod);
  }

  // Circular 20x Microscope Loupe pinned in upper-right quadrant magnifying center-edge aliasing
  vec2 aspect = vec2(uRes.x / max(uRes.y, 1.0), 1.0);
  vec2 loupeCenter = vec2(0.76, 0.72);
  float loupeR = 0.22;
  vec2 d = (vUv - loupeCenter) * aspect;
  float dist = length(d);
  if (dist < loupeR) {
    vec2 focusUv = vec2(0.50, 0.50);
    vec2 sampleUv = focusUv + ((vUv - loupeCenter) / max(uZoom * 0.22, 1.0));
    ivec2 lpx = clamp(ivec2(floor(vec2(sampleUv.x, 1.0 - sampleUv.y) * vec2(sz))), ivec2(0), sz - 1);
    lin = evalMethod(lpx, sz, uMethod);
  }

  vec3 srgb = ptp_srgb_oetf(clamp(lin, vec3(0.0), vec3(1.0)));

  // Split bar & loupe bezel ring
  float divLine = 1.0 - smoothstep(0.6, 1.6, abs(vUv.x - uSplit) * uRes.x);
  float ring = 1.0 - smoothstep(0.005, 0.012, abs(dist - loupeR));
  vec3 col = mix(srgb, vec3(0.95, 0.72, 0.26), max(divLine * 0.9, ring * 0.95));

  fragColor = ptp_ditherPremul(vec4(col, 1.0), 0.0);
}
`;

export function createView(): LabView<DemosaicArenaParams, DemosaicArenaReadouts, I18nKey> {
  let ctx: LabContext<DemosaicArenaParams, DemosaicArenaReadouts, I18nKey> | null = null;
  let program: WebGLProgram | null = null;
  let rawTex: WebGLTexture | null = null;
  let haTex: WebGLTexture | null = null;
  let locs: Record<string, WebGLUniformLocation | null> = {};
  let c2d: HiDpiCanvas2D | null = null;
  let fftMag: Float32Array | null = null;
  let currentTarget: DemosaicTarget | null = null;
  let cachedRaw: Float32Array | null = null;
  let dirty = true;
  let seq = 0;
  let unsubscribe: (() => void) | null = null;
  let unsubWorker: (() => void) | null = null;
  let resizeObs: ResizeObserver | null = null;

  const generateTargetData = (target: DemosaicTarget) => {
    const gt =
      target === 'siemens'
        ? patterns.siemensStar(TEX_SIZE, TEX_SIZE, 72, 2)
        : target === 'edge'
          ? patterns.slantedGrating(TEX_SIZE, TEX_SIZE, 5, 0.03, 0.45, 2)
          : patterns.macbethColorChecker(TEX_SIZE, TEX_SIZE, 'D65');
    const raw = patterns.sampleBayerRggb(gt, TEX_SIZE, TEX_SIZE);
    const haRgb = isp.demosaic(raw, TEX_SIZE, TEX_SIZE, 'hamilton-adams');
    const haRgba = new Uint8Array(TEX_SIZE * TEX_SIZE * 4);
    for (let i = 0; i < TEX_SIZE * TEX_SIZE; i += 1) {
      haRgba[i * 4] = Math.max(0, Math.min(255, Math.round(haRgb[i * 3]! * 255)));
      haRgba[i * 4 + 1] = Math.max(0, Math.min(255, Math.round(haRgb[i * 3 + 1]! * 255)));
      haRgba[i * 4 + 2] = Math.max(0, Math.min(255, Math.round(haRgb[i * 3 + 2]! * 255)));
      haRgba[i * 4 + 3] = 255;
    }
    return { raw, haRgba };
  };

  const uploadTextures = (target: DemosaicTarget) => {
    if (!ctx?.surface || !rawTex || !haTex) return;
    const gl = ctx.surface.gl;
    const { raw, haRgba } = generateTargetData(target);
    cachedRaw = raw;
    currentTarget = target;

    const rawBytes = new Uint8Array(TEX_SIZE * TEX_SIZE);
    for (let i = 0; i < raw.length; i += 1) {
      rawBytes[i] = Math.max(0, Math.min(255, Math.round(raw[i]! * 255)));
    }

    gl.bindTexture(gl.TEXTURE_2D, rawTex);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
    gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, TEX_SIZE, TEX_SIZE, gl.RED, gl.UNSIGNED_BYTE, rawBytes);

    gl.bindTexture(gl.TEXTURE_2D, haTex);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, TEX_SIZE, TEX_SIZE, gl.RGBA, gl.UNSIGNED_BYTE, haRgba);
    gl.bindTexture(gl.TEXTURE_2D, null);
  };

  const compile = () => {
    if (!ctx?.surface) return;
    const hub = getGpuHub();
    program = hub.program('ch7.demosaic-arena.v1', {
      vs: VS,
      fs: FS,
      libs: ['ink', 'isp', 'display'],
    });
    rawTex = hub.texture('ch7.demosaic-arena', {
      key: 'bayer-raw',
      width: TEX_SIZE,
      height: TEX_SIZE,
      format: 'r8',
    });
    haTex = hub.texture('ch7.demosaic-arena', {
      key: 'ha-recon',
      width: TEX_SIZE,
      height: TEX_SIZE,
      format: 'rgba8',
    });
    const gl = ctx.surface.gl;
    locs = {
      uRes: gl.getUniformLocation(program, 'uRes'),
      uRawTex: gl.getUniformLocation(program, 'uRawTex'),
      uHaTex: gl.getUniformLocation(program, 'uHaTex'),
      uMethod: gl.getUniformLocation(program, 'uMethod'),
      uSplit: gl.getUniformLocation(program, 'uSplit'),
      uZoom: gl.getUniformLocation(program, 'uZoom'),
    };
    uploadTextures(ctx.store.get().target);
  };

  const dispatchFft = () => {
    if (!ctx?.pixel || !cachedRaw) return;
    const p = ctx.store.get();
    // Crop center 128x128 parity-aligned Bayer patch for fast Worker 2D FFT spectrum
    const ox = ((TEX_SIZE - FFT_SIZE) / 2) & ~1;
    const crop = new Float32Array(FFT_SIZE * FFT_SIZE);
    for (let y = 0; y < FFT_SIZE; y += 1) {
      for (let x = 0; x < FFT_SIZE; x += 1) {
        crop[y * FFT_SIZE + x] = cachedRaw[(ox + y) * TEX_SIZE + ox + x]!;
      }
    }
    seq += 1;
    ctx.pixel.submit({
      labId: 'ch7.demosaic-arena',
      op: 'demosaic.fft',
      seq,
      scale: 'full',
      params: { method: p.method, channel: 'luma' },
      inputs: [{ key: 'raw', buffer: crop.buffer, w: FFT_SIZE, h: FFT_SIZE, format: 'f32' }],
    });
  };

  const drawSpectrum = () => {
    if (!ctx || !c2d) return;
    const pal = getPlotPalette(ctx.theme);
    const g = c2d.ctx;
    const W = c2d.width;
    const H = c2d.height;
    const isEn = ctx.locale === 'en';

    c2d.clear();
    g.fillStyle = pal.bg;
    g.fillRect(0, 0, W, H);

    g.fillStyle = pal.text;
    g.font = '600 12px ui-monospace, SFMono-Regular, monospace';
    g.fillText(
      isEn ? '2D FFT SPECTRUM · BAYER CARRIERS (L / C1 / C2)' : '2D FFT 频谱 · Bayer 载波 (L 中心 / C1 四角 / C2 边中)',
      12,
      20,
    );

    const side = Math.min(W - 36, H - 56);
    const ox = Math.floor((W - side) / 2);
    const oy = 30;

    if (fftMag && fftMag.length === FFT_SIZE * FFT_SIZE) {
      const img = g.createImageData(FFT_SIZE, FFT_SIZE);
      let maxLog = 1e-5;
      const logs = new Float32Array(FFT_SIZE * FFT_SIZE);
      for (let i = 0; i < fftMag.length; i += 1) {
        const lv = Math.log1p(fftMag[i]! * 8);
        logs[i] = lv;
        if (lv > maxLog) maxLog = lv;
      }
      const half = FFT_SIZE / 2;
      const isLight = ctx.theme === 'light';
      for (let y = 0; y < FFT_SIZE; y += 1) {
        for (let x = 0; x < FFT_SIZE; x += 1) {
          const sx = (x + half) % FFT_SIZE;
          const sy = (y + half) % FFT_SIZE;
          const t = Math.pow(logs[sy * FFT_SIZE + sx]! / maxLog, 1.25);
          const idx = (y * FFT_SIZE + x) * 4;
          if (isLight) {
            img.data[idx] = Math.round(252 - t * 210);
            img.data[idx + 1] = Math.round(250 - t * 145);
            img.data[idx + 2] = Math.round(244 - t * 50);
          } else {
            img.data[idx] = Math.round(16 + t * 235);
            img.data[idx + 1] = Math.round(20 + t * 165);
            img.data[idx + 2] = Math.round(30 + t * 80);
          }
          img.data[idx + 3] = 255;
        }
      }
      const tmp = document.createElement('canvas');
      tmp.width = FFT_SIZE;
      tmp.height = FFT_SIZE;
      tmp.getContext('2d')?.putImageData(img, 0, 0);
      g.drawImage(tmp, ox, oy, side, side);
    } else {
      g.fillStyle = pal.panel;
      g.fillRect(ox, oy, side, side);
    }

    // Carrier annotations (Alleysson et al. 2005)
    g.strokeStyle = pal.axis;
    g.lineWidth = 1;
    g.strokeRect(ox, oy, side, side);

    g.strokeStyle = pal.amber;
    g.beginPath();
    g.arc(ox + side / 2, oy + side / 2, side * 0.14, 0, Math.PI * 2);
    g.stroke();

    g.fillStyle = pal.amber;
    g.font = '600 10px ui-monospace, SFMono-Regular, monospace';
    g.fillText('L (0,0)', ox + side / 2 - 18, oy + side / 2 - side * 0.16);
    g.fillStyle = pal.cyan;
    g.fillText('C2 (±π,0)', ox + 6, oy + side / 2 + 4);
    g.fillStyle = pal.crimson;
    g.fillText('C1 (±π,±π)', ox + 6, oy + 14);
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

      if (ctx.pixel) {
        unsubWorker = ctx.pixel.onResult((res) => {
          if (res.labId !== 'ch7.demosaic-arena' || res.op !== 'demosaic.fft') return;
          const out = res.outputs[0];
          if (out) {
            fftMag = new Float32Array(out.buffer);
            dirty = true;
            ctx?.requestFrame();
          }
        });
      }

      unsubscribe = ctx.store.subscribe((p) => {
        if (p.target !== currentTarget) {
          uploadTextures(p.target);
        }
        dirty = true;
        dispatchFft();
        ctx?.requestFrame();
      });
      dispatchFft();
    },
    render(_frame: LabFrame) {
      if (!ctx) return;
      drawSpectrum();
      if (!ctx.surface || !program || !rawTex || !haTex || !ctx.surface.begin()) {
        dirty = false;
        return;
      }
      const gl = ctx.surface.gl;
      const p = ctx.store.get();
      const mIdx = p.method === 'nearest' ? 0 : p.method === 'bilinear' ? 1 : p.method === 'malvar' ? 2 : 3;

      gl.useProgram(program);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, rawTex);
      gl.activeTexture(gl.TEXTURE1);
      gl.bindTexture(gl.TEXTURE_2D, haTex);
      if (locs.uRawTex) gl.uniform1i(locs.uRawTex, 0);
      if (locs.uHaTex) gl.uniform1i(locs.uHaTex, 1);
      if (locs.uRes) gl.uniform2f(locs.uRes, ctx.surface.width, ctx.surface.height);
      if (locs.uMethod) gl.uniform1i(locs.uMethod, mIdx);
      if (locs.uSplit) gl.uniform1f(locs.uSplit, p.splitPos);
      if (locs.uZoom) gl.uniform1f(locs.uZoom, p.zoom);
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
      rawTex = null;
      haTex = null;
    },
    async onGpuRestored() {
      compile();
      dispatchFft();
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
      unsubWorker?.();
      resizeObs?.disconnect();
      ctx?.pixel?.dispose('ch7.demosaic-arena');
      program = null;
      rawTex = null;
      haTex = null;
      c2d = null;
      ctx = null;
    },
  };
}
