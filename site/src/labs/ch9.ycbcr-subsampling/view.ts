import type { LabContext, LabFrame, LabView, ThemeMode } from '@ptp/lab-contract';
import { patterns } from '@ptp/physics';
import { getGpuHub } from '../../runtime/gpu-hub';
import { createHiDpiCanvas2D, type HiDpiCanvas2D } from '../../runtime/canvas2d';
import { getPlotPalette } from '../shared/plot-theme';
import type { I18nKey } from '../../i18n/zh';
import type { YcbcrParams, YcbcrReadouts, YcbcrTarget } from './manifest';

const TEX_W = 160;
const TEX_H = 120;

const VS = `
layout(location = 0) in vec2 aPos;
out vec2 vUv;
void main() {
  vUv = aPos * 0.5 + 0.5;
  gl_Position = vec4(aPos, 0.0, 1.0);
}
`;

// Uses @ptp/shader-kernels ptp_rgb_to_ycbcr_601 directly to execute real 4:4:4 / 4:2:2 / 4:2:0 subsampling + 8x loupe!
const FS = `
in vec2 vUv;
out vec4 fragColor;

uniform vec2 uRes;
uniform highp sampler2D uSrcTex;
uniform int uSampling; // 0: 444, 1: 422, 2: 420
uniform int uPlane;    // 0: rgb, 1: y, 2: cb, 3: cr
uniform float uZoom;

vec3 ycbcrToRgb(vec3 ycc) {
  float y = ycc.x;
  float cb = ycc.y - 128.0;
  float cr = ycc.z - 128.0;
  return clamp(vec3(
    y + 1.402 * cr,
    y - 0.344136 * cb - 0.714136 * cr,
    y + 1.772 * cb
  ) / 255.0, 0.0, 1.0);
}

vec3 evalSubsampled(ivec2 px, ivec2 sz, int mode, int plane) {
  vec3 rgb0 = texelFetch(uSrcTex, clamp(px, ivec2(0), sz - 1), 0).rgb * 255.0;
  vec3 ycc0 = ptp_rgb_to_ycbcr_601(rgb0);
  float y = ycc0.x;
  vec2 chroma = ycc0.yz;

  if (mode == 1) {
    // 4:2:2 horizontal 2x1 chroma average
    ivec2 b = ivec2(px.x & ~1, px.y);
    vec3 c0 = ptp_rgb_to_ycbcr_601(texelFetch(uSrcTex, clamp(b, ivec2(0), sz - 1), 0).rgb * 255.0);
    vec3 c1 = ptp_rgb_to_ycbcr_601(texelFetch(uSrcTex, clamp(b + ivec2(1, 0), ivec2(0), sz - 1), 0).rgb * 255.0);
    chroma = 0.5 * (c0.yz + c1.yz);
  } else if (mode == 2) {
    // 4:2:0 2x2 block chroma average
    ivec2 b = ivec2(px.x & ~1, px.y & ~1);
    vec3 c00 = ptp_rgb_to_ycbcr_601(texelFetch(uSrcTex, clamp(b, ivec2(0), sz - 1), 0).rgb * 255.0);
    vec3 c10 = ptp_rgb_to_ycbcr_601(texelFetch(uSrcTex, clamp(b + ivec2(1, 0), ivec2(0), sz - 1), 0).rgb * 255.0);
    vec3 c01 = ptp_rgb_to_ycbcr_601(texelFetch(uSrcTex, clamp(b + ivec2(0, 1), ivec2(0), sz - 1), 0).rgb * 255.0);
    vec3 c11 = ptp_rgb_to_ycbcr_601(texelFetch(uSrcTex, clamp(b + ivec2(1, 1), ivec2(0), sz - 1), 0).rgb * 255.0);
    chroma = 0.25 * (c00.yz + c10.yz + c01.yz + c11.yz);
  }

  if (plane == 1) return vec3(y / 255.0);
  if (plane == 2) return ycbcrToRgb(vec3(128.0, chroma.x, 128.0));
  if (plane == 3) return ycbcrToRgb(vec3(128.0, 128.0, chroma.y));
  return ycbcrToRgb(vec3(y, chroma.x, chroma.y));
}

void main() {
  ivec2 sz = textureSize(uSrcTex, 0);
  vec2 uv = vec2(vUv.x, 1.0 - vUv.y);
  ivec2 px = clamp(ivec2(floor(uv * vec2(sz))), ivec2(0), sz - 1);
  vec3 col = evalSubsampled(px, sz, uSampling, uPlane);

  // 8x Pixel Microscope Loupe in lower-right corner exposing 2x2 chroma macro-blocks
  vec2 aspect = vec2(uRes.x / max(uRes.y, 1.0), 1.0);
  vec2 loupeCenter = vec2(0.73, 0.34);
  float loupeR = 0.28;
  float dist = length((vUv - loupeCenter) * aspect);
  if (uZoom > 1.1 && dist < loupeR) {
    vec2 focusUv = vec2(0.32, 0.45);
    vec2 sampleUv = focusUv + (vUv - loupeCenter) / max(uZoom * 0.55, 1.0);
    vec2 fpx = vec2(sampleUv.x, 1.0 - sampleUv.y) * vec2(sz);
    ivec2 lpx = clamp(ivec2(floor(fpx)), ivec2(0), sz - 1);
    col = evalSubsampled(lpx, sz, uSampling, uPlane);
    // Subtle 2x2 chroma grid lines inside loupe when 4:2:0 is active
    if (uSampling == 2) {
      vec2 g2 = fract(fpx * 0.5);
      float grid = (1.0 - smoothstep(0.0, 0.06, min(g2.x, 1.0 - g2.x))) + (1.0 - smoothstep(0.0, 0.06, min(g2.y, 1.0 - g2.y)));
      col = mix(col, vec3(1.0, 0.92, 0.4), clamp(grid, 0.0, 1.0) * 0.32);
    }
  }

  float ring = uZoom > 1.1 ? (1.0 - smoothstep(0.005, 0.012, abs(dist - loupeR))) : 0.0;
  col = mix(col, vec3(0.95, 0.72, 0.26), ring * 0.95);
  fragColor = ptp_ditherPremul(vec4(col, 1.0), 0.0);
}
`;

export function createView(): LabView<YcbcrParams, YcbcrReadouts, I18nKey> {
  let ctx: LabContext<YcbcrParams, YcbcrReadouts, I18nKey> | null = null;
  let program: WebGLProgram | null = null;
  let srcTex: WebGLTexture | null = null;
  let locs: Record<string, WebGLUniformLocation | null> = {};
  let c2d: HiDpiCanvas2D | null = null;
  let currentTarget: YcbcrTarget | null = null;
  let dirty = true;
  let unsubscribe: (() => void) | null = null;
  let resizeObs: ResizeObserver | null = null;

  const uploadTarget = (target: YcbcrTarget) => {
    if (!ctx?.surface || !srcTex) return;
    const gl = ctx.surface.gl;
    const rgba = new Uint8Array(TEX_W * TEX_H * 4);
    if (target === 'redblue') {
      const rgb = patterns.chroma420Target(TEX_W, TEX_H);
      for (let i = 0; i < TEX_W * TEX_H; i += 1) {
        rgba[i * 4] = rgb[i * 3]!;
        rgba[i * 4 + 1] = rgb[i * 3 + 1]!;
        rgba[i * 4 + 2] = rgb[i * 3 + 2]!;
        rgba[i * 4 + 3] = 255;
      }
    } else {
      for (let y = 0; y < TEX_H; y += 1) {
        for (let x = 0; x < TEX_W; x += 1) {
          const u = x / TEX_W;
          const v = y / TEX_H;
          const i = (y * TEX_W + x) * 4;
          const ridge = 0.52 + 0.09 * Math.sin(u * 9) + 0.04 * Math.cos(u * 21);
          if (v < ridge) {
            // Warm sky & soft clouds
            const c = Math.max(0, Math.sin(u * 12) * Math.cos(v * 14));
            rgba[i] = Math.round(75 + 140 * v + c * 35);
            rgba[i + 1] = Math.round(130 + 85 * v + c * 30);
            rgba[i + 2] = Math.round(220 - 30 * v + c * 15);
          } else {
            // Mountain meadow & golden sunlit path
            const sun = Math.exp(-((u - 0.5) ** 2) * 14);
            rgba[i] = Math.round(52 + 80 * sun);
            rgba[i + 1] = Math.round(118 + 52 * sun + 18 * Math.sin(u * 35));
            rgba[i + 2] = Math.round(48 + 24 * v);
          }
          rgba[i + 3] = 255;
        }
      }
    }
    gl.bindTexture(gl.TEXTURE_2D, srcTex);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, TEX_W, TEX_H, gl.RGBA, gl.UNSIGNED_BYTE, rgba);
    gl.bindTexture(gl.TEXTURE_2D, null);
    currentTarget = target;
  };

  const compile = () => {
    if (!ctx?.surface) return;
    const hub = getGpuHub();
    program = hub.program('ch9.ycbcr.v1', {
      vs: VS,
      fs: FS,
      libs: ['ink', 'display'],
    });
    srcTex = hub.texture('ch9.ycbcr-subsampling', {
      key: 'ycbcr-src',
      width: TEX_W,
      height: TEX_H,
      format: 'rgba8',
    });
    const gl = ctx.surface.gl;
    locs = {
      uRes: gl.getUniformLocation(program, 'uRes'),
      uSrcTex: gl.getUniformLocation(program, 'uSrcTex'),
      uSampling: gl.getUniformLocation(program, 'uSampling'),
      uPlane: gl.getUniformLocation(program, 'uPlane'),
      uZoom: gl.getUniformLocation(program, 'uZoom'),
    };
    uploadTarget(ctx.store.get().target);
  };

  const drawDiagram = () => {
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
    g.fillText(
      isEn ? `4×2 SAMPLING GRID · ${p.sampling.split('').join(':')}` : `4×2 采样网格解剖 · ${p.sampling.split('').join(':')}`,
      14,
      20,
    );

    const cell = Math.min(34, Math.floor((W - 60) / 8));
    const yOx = 16;
    const yOy = 42;

    // Luma Y 4x2 grid (always full resolution 8 samples)
    g.fillStyle = pal.muted;
    g.font = '600 10px ui-monospace, SFMono-Regular, monospace';
    g.fillText(isEn ? 'Luma Y (100%)' : '亮度 Y (全分辨率)', yOx, yOy - 6);
    for (let r = 0; r < 2; r += 1) {
      for (let c = 0; c < 4; c += 1) {
        const x = yOx + c * cell;
        const y = yOy + r * cell;
        g.fillStyle = pal.panel;
        g.fillRect(x + 1, y + 1, cell - 2, cell - 2);
        g.strokeStyle = pal.text;
        g.strokeRect(x + 1, y + 1, cell - 2, cell - 2);
        g.fillStyle = pal.text;
        g.fillText('Y', x + cell * 0.36, y + cell * 0.62);
      }
    }

    // Chroma Cb/Cr 4x2 grid showing block merging!
    const cOx = yOx + cell * 4 + 22;
    g.fillStyle = pal.muted;
    g.fillText(isEn ? 'Chroma Cb / Cr' : '色度 Cb / Cr', cOx, yOy - 6);
    const sx = p.sampling === '444' ? 1 : 2;
    const sy = p.sampling === '420' ? 2 : 1;
    let idx = 1;
    for (let r = 0; r < 2; r += sy) {
      for (let c = 0; c < 4; c += sx) {
        const x = cOx + c * cell;
        const y = yOy + r * cell;
        const bw = cell * sx - 2;
        const bh = cell * sy - 2;
        g.fillStyle = idx % 2 === 0 ? pal.cyan : pal.crimson;
        g.globalAlpha = 0.24;
        g.fillRect(x + 1, y + 1, bw, bh);
        g.globalAlpha = 1;
        g.strokeStyle = idx % 2 === 0 ? pal.cyan : pal.crimson;
        g.lineWidth = 1.6;
        g.strokeRect(x + 1, y + 1, bw, bh);
        g.fillStyle = pal.text;
        g.fillText(`C${idx}`, x + bw * 0.36, y + bh * 0.58);
        idx += 1;
      }
    }
    g.lineWidth = 1;

    // Bottom: Red vs Blue BT.601 YCbCr breakdown explaining why Red/Blue text collapses under 4:2:0
    const by = yOy + cell * 2 + 28;
    g.fillStyle = pal.text;
    g.font = '600 10.5px ui-monospace, SFMono-Regular, monospace';
    g.fillText(isEn ? 'WHY RED/BLUE TEXT FAILS IN 4:2:0:' : '红底蓝字在 4:2:0 下破功的数学原因:', 14, by);
    g.font = '10px ui-monospace, SFMono-Regular, monospace';
    g.fillStyle = pal.crimson;
    g.fillText('Red  (255,0,0)  → Y= 76.2  Cb= 85.0  Cr=255.0', 14, by + 20);
    g.fillStyle = pal.cyan;
    g.fillText('Blue (0,0,255)  → Y= 29.1  Cb=255.0  Cr=107.3', 14, by + 36);
    g.fillStyle = pal.amber;
    g.fillText(
      isEn
        ? 'Huge ΔCb/ΔCr (+170/-148) gets averaged over 2×2 blocks!'
        : '剧烈色度跳变 (ΔCb=170, ΔCr=148) 被 2×2 块粗暴平均!',
      14,
      by + 54,
    );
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
        if (p.target !== currentTarget) uploadTarget(p.target);
        dirty = true;
        ctx?.requestFrame();
      });
    },
    render(_frame: LabFrame) {
      if (!ctx) return;
      drawDiagram();
      if (!ctx.surface || !program || !srcTex || !ctx.surface.begin()) {
        dirty = false;
        return;
      }
      const gl = ctx.surface.gl;
      const p = ctx.store.get();
      const sampIdx = p.sampling === '444' ? 0 : p.sampling === '422' ? 1 : 2;
      const planeIdx = p.plane === 'rgb' ? 0 : p.plane === 'y' ? 1 : p.plane === 'cb' ? 2 : 3;

      gl.useProgram(program);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, srcTex);
      if (locs.uSrcTex) gl.uniform1i(locs.uSrcTex, 0);
      if (locs.uRes) gl.uniform2f(locs.uRes, ctx.surface.width, ctx.surface.height);
      if (locs.uSampling) gl.uniform1i(locs.uSampling, sampIdx);
      if (locs.uPlane) gl.uniform1i(locs.uPlane, planeIdx);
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
