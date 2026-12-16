import type { LabContext, LabFrame, LabView } from '@ptp/lab-contract';
import { optics } from '@ptp/physics';
import { getGpuHub, type HubTextureFormat } from '../../runtime/gpu-hub';
import type { I18nKey } from '../../i18n/zh';
import type { SeidelParams, SeidelReadouts } from './manifest';

const PSF_GRID_SIZE = 64 as const;
const PSF_MAX_RADIUS = 4.0;

const VS = `
layout(location = 0) in vec2 aPos;
out vec2 vUv;
void main() {
  vUv = aPos * 0.5 + 0.5;
  gl_Position = vec4(aPos, 0.0, 1.0);
}
`;

// Left half: Pupil Wavefront OPD Interferogram via @ptp/shader-kernels ptp_seidel_opd
// Right half: O(1) lookup of precomputed RGB Seidel PSF texture via @ptp/shader-kernels ptp_seidel_psf_lut!
const FS = `
in vec2 vUv;
out vec4 fragColor;

uniform vec2 uRes;
uniform float uSph;
uniform float uComa;
uniform float uAstig;
uniform highp sampler2D uPsfTex;

void main() {
  float split = 0.5;

  // Divider line
  float divD = abs(vUv.x - split) * uRes.x;
  float divLine = 1.0 - smoothstep(0.5, 1.5, divD);

  vec3 rad = vec3(0.0);
  float guideAlpha = 0.0;

  if (vUv.x < split) {
    // Left: Pupil Wavefront OPD heatmap + Twyman-Green interference fringes
    vec2 localUv = vec2(vUv.x / split, vUv.y);
    vec2 subAspect = vec2((uRes.x * split) / max(uRes.y, 1.0), 1.0);
    vec2 q = (localUv - 0.5) * 2.4 * subAspect;
    float r = length(q);
    float mask = 1.0 - smoothstep(0.98, 1.02, r);
    float ring = 1.0 - smoothstep(0.015, 0.03, abs(r - 1.0));

    float opd = ptp_seidel_opd(q.x, q.y, 0.85, uSph, uComa, uAstig, 0.0, 0.0);
    float fringes = 0.5 + 0.5 * cos(6.2831853 * opd / 0.55);
    vec3 heat = mix(vec3(0.18, 0.62, 1.0), vec3(1.0, 0.58, 0.14), clamp(0.5 + opd * 0.45, 0.0, 1.0));
    rad = heat * (0.35 + 0.85 * fringes) * mask;
    guideAlpha = ring * 0.45;
  } else {
    // Right: Precomputed Seidel RGB PSF texture lookup (zero per-fragment pupil loops)
    vec2 localUv = vec2((vUv.x - split) / (1.0 - split), vUv.y);
    vec2 subAspect = vec2((uRes.x * (1.0 - split)) / max(uRes.y, 1.0), 1.0);
    vec2 img = (localUv - 0.5) * 6.4 * subAspect;

    vec3 psf = ptp_seidel_psf_lut(uPsfTex, img, 4.0);
    // buildSeidelPsfGrid normalizes by valid pupil ray count (~56 rays), scale to match optical exposure
    rad = psf * (uThemeParams.x > 0.5 ? 12.5 : 5.2);
    float crossHair = (1.0 - smoothstep(0.0, 0.035, min(abs(img.x), abs(img.y)))) * 0.22;
    guideAlpha = crossHair;
  }

  vec2 edge = smoothstep(vec2(0.0), vec2(0.04), vUv) * smoothstep(vec2(0.0), vec2(0.04), 1.0 - vUv);
  vec4 optical = ptp_present(rad * edge.x * edge.y, 0.0);
  vec3 gCol = uThemeParams.x > 0.5 ? vec3(0.32, 0.29, 0.25) : vec3(0.55, 0.62, 0.74);
  float ga = clamp(guideAlpha + divLine * 0.35, 0.0, 0.55);
  fragColor = ptp_over(optical, vec4(gCol * ga, ga));
}
`;

export function createView(): LabView<SeidelParams, SeidelReadouts, I18nKey> {
  let ctx: LabContext<SeidelParams, SeidelReadouts, I18nKey> | null = null;
  let program: WebGLProgram | null = null;
  let psfTex: WebGLTexture | null = null;
  let locs: Record<string, WebGLUniformLocation | null> = {};
  let lastPsfSig = '';
  const rgbaScratch = new Float32Array(PSF_GRID_SIZE * PSF_GRID_SIZE * 4);
  let dirty = true;
  let unsubscribe: (() => void) | null = null;
  let resizeObs: ResizeObserver | null = null;

  const rebuildPsfBuffer = (p: Readonly<SeidelParams>) => {
    const effSph = p.asphere ? p.spherical_um * 0.12 : p.spherical_um;
    const chromaSpread = p.glassPair === 'apo' ? 0.03 : 0.24;
    const base = {
      spherical_um: effSph,
      coma_um: p.coma_um,
      astigmatism_um: p.astigmatism_um,
      fieldCurvature_um: 0,
      distortion_um: 0,
      field: 0.85,
      maxRadius: PSF_MAX_RADIUS,
    };
    const rGrid = optics.buildSeidelPsfGrid({ ...base, chromaShift: -0.55 * chromaSpread }, PSF_GRID_SIZE);
    const gGrid = optics.buildSeidelPsfGrid({ ...base, chromaShift: 0 }, PSF_GRID_SIZE);
    const bGrid = optics.buildSeidelPsfGrid({ ...base, chromaShift: 1.15 * chromaSpread }, PSF_GRID_SIZE);
    const count = PSF_GRID_SIZE * PSF_GRID_SIZE;
    for (let i = 0; i < count; i += 1) {
      rgbaScratch[i * 4] = rGrid[i]!;
      rgbaScratch[i * 4 + 1] = gGrid[i]!;
      rgbaScratch[i * 4 + 2] = bGrid[i]!;
      rgbaScratch[i * 4 + 3] = 1.0;
    }
  };

  const uploadPsfTexture = (
    gl: WebGL2RenderingContext,
    tex: WebGLTexture,
    effectiveFormat: HubTextureFormat,
  ) => {
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 4);
    if (effectiveFormat === 'rgba32f') {
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA32F, PSF_GRID_SIZE, PSF_GRID_SIZE, 0, gl.RGBA, gl.FLOAT, rgbaScratch);
    } else {
      const u8 = new Uint8Array(rgbaScratch.length);
      for (let i = 0; i < rgbaScratch.length; i += 1) {
        u8[i] = Math.max(0, Math.min(255, Math.round(rgbaScratch[i]! * 255)));
      }
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, PSF_GRID_SIZE, PSF_GRID_SIZE, 0, gl.RGBA, gl.UNSIGNED_BYTE, u8);
    }
    gl.bindTexture(gl.TEXTURE_2D, null);
  };

  const ensurePsfCurrent = () => {
    if (!ctx?.surface || !psfTex) return;
    const p = ctx.store.get();
    const sig = `${p.spherical_um}:${p.coma_um}:${p.astigmatism_um}:${p.asphere ? 1 : 0}:${p.glassPair}`;
    if (sig === lastPsfSig) return;
    lastPsfSig = sig;
    rebuildPsfBuffer(p);
    uploadPsfTexture(
      ctx.surface.gl,
      psfTex,
      getGpuHub().hasFloatBuffers('ch2.seidel-workshop') ? 'rgba32f' : 'rgba8',
    );
  };

  const compile = () => {
    if (!ctx?.surface) return;
    const hub = getGpuHub();
    program = hub.program('ch2.seidel-psf.v2', {
      vs: VS,
      fs: FS,
      libs: ['ink', 'optics'],
    });
    const p = ctx.store.get();
    lastPsfSig = `${p.spherical_um}:${p.coma_um}:${p.astigmatism_um}:${p.asphere ? 1 : 0}:${p.glassPair}`;
    rebuildPsfBuffer(p);
    psfTex = hub.texture('ch2.seidel-workshop', {
      key: 'seidel-psf-64',
      width: PSF_GRID_SIZE,
      height: PSF_GRID_SIZE,
      format: 'rgba32f',
      recipe: (gl, tex, eff) => uploadPsfTexture(gl, tex, eff),
    });
    const gl = ctx.surface.gl;
    locs = {
      uRes: gl.getUniformLocation(program, 'uRes'),
      uSph: gl.getUniformLocation(program, 'uSph'),
      uComa: gl.getUniformLocation(program, 'uComa'),
      uAstig: gl.getUniformLocation(program, 'uAstig'),
      uPsfTex: gl.getUniformLocation(program, 'uPsfTex'),
    };
  };

  return {
    mount(labCtx) {
      ctx = labCtx;
      compile();
      const canvas = ctx.root.querySelector<HTMLCanvasElement>('[data-lab-canvas]');
      if (canvas && ctx.surface && typeof ResizeObserver !== 'undefined') {
        const syncSize = () => {
          const r = canvas.getBoundingClientRect();
          if (r.width > 0 && r.height > 0) {
            ctx?.surface?.resize(r.width, r.height);
            dirty = true;
            ctx?.requestFrame();
          }
        };
        resizeObs = new ResizeObserver(syncSize);
        resizeObs.observe(canvas);
        syncSize();
      }
      unsubscribe = ctx.store.subscribe(() => {
        dirty = true;
        ctx?.requestFrame();
      });
    },
    render(_frame: LabFrame) {
      if (!ctx?.surface || !program || !psfTex || !ctx.surface.begin()) return;
      ensurePsfCurrent();
      const gl = ctx.surface.gl;
      const p = ctx.store.get();
      const effSph = p.asphere ? p.spherical_um * 0.12 : p.spherical_um;
      gl.useProgram(program);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, psfTex);
      if (locs.uPsfTex) gl.uniform1i(locs.uPsfTex, 0);
      if (locs.uRes) gl.uniform2f(locs.uRes, ctx.surface.width, ctx.surface.height);
      if (locs.uSph) gl.uniform1f(locs.uSph, effSph);
      if (locs.uComa) gl.uniform1f(locs.uComa, p.coma_um);
      if (locs.uAstig) gl.uniform1f(locs.uAstig, p.astigmatism_um);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      ctx.surface.end();
      dirty = false;
    },
    needsFrame() {
      return dirty;
    },
    onTheme() {
      dirty = true;
      ctx?.requestFrame();
    },
    setReducedMotion() {
      dirty = true;
    },
    onGpuLost() {
      program = null;
      psfTex = null;
      lastPsfSig = '';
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
      psfTex = null;
      lastPsfSig = '';
      ctx = null;
    },
  };
}
