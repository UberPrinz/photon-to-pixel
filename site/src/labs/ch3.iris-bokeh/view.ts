import type { LabContext, LabFrame, LabView } from '@ptp/lab-contract';
import { camera } from '@ptp/physics';
import { getGpuHub } from '../../runtime/gpu-hub';
import type { I18nKey } from '../../i18n/zh';
import type { IrisBokehParams, IrisBokehReadouts } from './manifest';

const VS = `
layout(location = 0) in vec2 aPos;
out vec2 vUv;
void main() {
  vUv = aPos * 0.5 + 0.5;
  gl_Position = vec4(aPos, 0.0, 1.0);
}
`;

// Split WebGL2 render: Left = Worker 2D FFT Diffraction Starburst (from real polygon iris mask),
// Right = Out-of-Focus Bokeh PSF Disc with spherical aberration profile (Creamy vs Soap-Bubble)
const FS = `
in vec2 vUv;
out vec4 fragColor;

uniform vec2 uRes;
uniform sampler2D uFftTex;
uniform float uHasFft;
uniform float uBlades;
uniform float uFNumber;
uniform float uRoundness;
uniform float uSpherical;

float polygonRadius(float ang, float n, float roundness) {
  float sector = 6.2831853 / max(n, 3.0);
  float local = mod(ang + sector * 0.5, sector) - sector * 0.5;
  float poly = 1.0 / max(0.2, cos(local));
  return mix(poly, 1.0, clamp(roundness, 0.0, 1.0));
}

void main() {
  float split = 0.52;
  float divLine = 1.0 - smoothstep(0.5, 1.5, abs(vUv.x - split) * uRes.x);
  vec3 rad = vec3(0.0);

  if (vUv.x < split) {
    vec2 local = vec2(vUv.x / split, vUv.y);
    vec2 subAspect = vec2((uRes.x * split) / max(uRes.y, 1.0), 1.0);
    vec2 q = (local - 0.5) * 2.0 * subAspect;
    float r = length(q);
    float ang = atan(q.y, q.x);

    // Sample centered FFT magnitude texture if ready, blended with clean analytical Fraunhofer spikes
    vec2 fftUv = clamp((q * 0.48) + 0.5, 0.0, 1.0);
    float fftMag = uHasFft > 0.5 ? texture(uFftTex, fftUv).r : 0.0;

    float n = floor(uBlades + 0.5);
    float spikes = mod(n, 2.0) < 0.5 ? n : 2.0 * n;
    float spokeWave = abs(cos(spikes * 0.5 * (ang + 3.14159265 / n)));
    float sharpness = mix(18.0, 95.0, (1.0 - uRoundness) * smoothstep(2.0, 11.0, uFNumber));
    float rayPattern = pow(spokeWave, sharpness) * exp(-r * mix(4.2, 1.8, smoothstep(2.0, 11.0, uFNumber)));
    float core = exp(-r * r * 26.0) * 1.9;
    float intensity = core + rayPattern * (1.25 - 0.75 * uRoundness) + fftMag * 1.35;
    vec3 col = mix(vec3(0.98, 0.72, 0.28), vec3(0.56, 0.84, 1.0), clamp(r * 0.9, 0.0, 1.0));
    rad = col * intensity;
  } else {
    vec2 local = vec2((vUv.x - split) / (1.0 - split), vUv.y);
    vec2 subAspect = vec2((uRes.x * (1.0 - split)) / max(uRes.y, 1.0), 1.0);
    vec2 q = (local - 0.5) * 2.3 * subAspect;

    // Bokeh disc size scales with 1/N (defocus circle diameter)
    float discScale = clamp(1.35 / pow(uFNumber / 1.4, 0.52), 0.28, 0.92);
    float r = length(q);
    float ang = atan(q.y, q.x);
    float edgeR = discScale * 0.62 * polygonRadius(ang, floor(uBlades + 0.5), uRoundness);
    float rho = r / max(edgeR, 0.02);

    float mask = 1.0 - smoothstep(0.96, 1.03, rho);
    // Under-corrected spherical (<0): creamy center-weighted rolloff
    // Over-corrected spherical (>0): bright hard soap-bubble rim
    float creamy = exp(-rho * rho * 1.9);
    float flatDisc = 0.78;
    float bubble = 0.36 + 1.35 * smoothstep(0.68, 0.96, rho) * (1.0 - smoothstep(0.96, 1.02, rho));
    float profile = uSpherical < 0.0
      ? mix(flatDisc, creamy, -uSpherical)
      : mix(flatDisc, bubble, uSpherical);

    vec3 bokehCol = mix(vec3(1.0, 0.76, 0.34), vec3(0.42, 0.82, 1.0), smoothstep(0.5, 1.0, rho) * max(0.0, uSpherical));
    rad = bokehCol * profile * mask * 1.35;
  }

  vec2 edge = smoothstep(vec2(0.0), vec2(0.04), vUv) * smoothstep(vec2(0.0), vec2(0.04), 1.0 - vUv);
  vec4 optical = ptp_present(rad * edge.x * edge.y, 0.0);
  vec3 gCol = uThemeParams.x > 0.5 ? vec3(0.32, 0.29, 0.25) : vec3(0.55, 0.62, 0.74);
  fragColor = ptp_over(optical, vec4(gCol * divLine * 0.35, divLine * 0.35));
}
`;

export function createView(): LabView<IrisBokehParams, IrisBokehReadouts, I18nKey> {
  let ctx: LabContext<IrisBokehParams, IrisBokehReadouts, I18nKey> | null = null;
  let program: WebGLProgram | null = null;
  let fftTex: WebGLTexture | null = null;
  let hasFft = false;
  let locs: Record<string, WebGLUniformLocation | null> = {};
  let dirty = true;
  let seq = 0;
  let unsubWorker: (() => void) | null = null;
  let unsubscribe: (() => void) | null = null;
  let resizeObs: ResizeObserver | null = null;

  const FFT_SIZE = 128;

  const compile = () => {
    if (!ctx?.surface) return;
    const hub = getGpuHub();
    program = hub.program('ch3.iris-bokeh.v1', {
      vs: VS,
      fs: FS,
      libs: ['ink'],
    });
    fftTex = hub.texture('ch3.iris-bokeh', {
      key: 'fft-mag',
      width: FFT_SIZE,
      height: FFT_SIZE,
      format: 'r8',
    });
    const gl = ctx.surface.gl;
    locs = {
      uRes: gl.getUniformLocation(program, 'uRes'),
      uFftTex: gl.getUniformLocation(program, 'uFftTex'),
      uHasFft: gl.getUniformLocation(program, 'uHasFft'),
      uBlades: gl.getUniformLocation(program, 'uBlades'),
      uFNumber: gl.getUniformLocation(program, 'uFNumber'),
      uRoundness: gl.getUniformLocation(program, 'uRoundness'),
      uSpherical: gl.getUniformLocation(program, 'uSpherical'),
    };
  };

  const dispatchFft = () => {
    if (!ctx?.pixel) return;
    const p = ctx.store.get();
    const blades = Math.round(p.blades);
    const mask = new Float32Array(FFT_SIZE * FFT_SIZE);
    const half = FFT_SIZE / 2;
    const baseR = (FFT_SIZE * 0.24) * Math.max(0.32, Math.min(1, 2.8 / p.fNumber));
    for (let y = 0; y < FFT_SIZE; y++) {
      for (let x = 0; x < FFT_SIZE; x++) {
        const dx = x - half + 0.5;
        const dy = y - half + 0.5;
        const r = Math.hypot(dx, dy);
        const deg = (Math.atan2(dy, dx) * 180) / Math.PI;
        const bound = camera.irisBoundaryRadius_mm(deg, blades, baseR, p.roundness, 0);
        mask[y * FFT_SIZE + x] = r <= bound ? 1.0 : 0.0;
      }
    }
    seq += 1;
    ctx.pixel.submit({
      labId: 'ch3.iris-bokeh',
      op: 'fft2d.magnitude',
      seq,
      scale: 'full',
      inputs: [{ key: 'aperture', buffer: mask.buffer, w: FFT_SIZE, h: FFT_SIZE, format: 'f32' }],
    });
  };

  const syncAnatomy = () => {
    if (!ctx) return;
    const p = ctx.store.get();
    const apertureEl = ctx.root.querySelector<SVGGElement>('[data-part="iris.aperture.lit"]');
    if (apertureEl) {
      const ratio = Math.max(0.28, Math.min(1.05, Math.sqrt(2.0 / p.fNumber)));
      apertureEl.style.opacity = String(0.35 + ratio * 0.65);
    }
  };

  return {
    mount(labCtx) {
      ctx = labCtx;
      compile();

      const glCanvas = ctx.root.querySelector<HTMLCanvasElement>('[data-lab-canvas]');
      if (glCanvas && ctx.surface && typeof ResizeObserver !== 'undefined') {
        const syncSize = () => {
          const r = glCanvas.getBoundingClientRect();
          if (r.width > 0 && r.height > 0) {
            ctx?.surface?.resize(r.width, r.height);
            dirty = true;
            ctx?.requestFrame();
          }
        };
        resizeObs = new ResizeObserver(syncSize);
        resizeObs.observe(glCanvas);
        syncSize();
      }

      if (ctx.pixel) {
        unsubWorker = ctx.pixel.onResult((res) => {
          if (res.labId !== 'ch3.iris-bokeh' || res.op !== 'fft2d.magnitude' || !ctx?.surface || !fftTex) return;
          const out = res.outputs[0];
          if (!out) return;
          const mag = new Float32Array(out.buffer);
          const bytes = new Uint8Array(FFT_SIZE * FFT_SIZE);
          let maxLog = 1e-5;
          const logs = new Float32Array(FFT_SIZE * FFT_SIZE);
          for (let i = 0; i < mag.length; i++) {
            const v = Math.log1p(mag[i]! * 12);
            logs[i] = v;
            if (v > maxLog) maxLog = v;
          }
          // FFT shift quadrants so DC is centered at (0.5, 0.5)
          const half = FFT_SIZE / 2;
          for (let y = 0; y < FFT_SIZE; y++) {
            for (let x = 0; x < FFT_SIZE; x++) {
              const sx = (x + half) % FFT_SIZE;
              const sy = (y + half) % FFT_SIZE;
              const norm = Math.pow(logs[sy * FFT_SIZE + sx]! / maxLog, 1.5);
              bytes[y * FFT_SIZE + x] = Math.min(255, Math.round(norm * 255));
            }
          }
          const gl = ctx.surface.gl;
          gl.bindTexture(gl.TEXTURE_2D, fftTex);
          gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
          gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, FFT_SIZE, FFT_SIZE, gl.RED, gl.UNSIGNED_BYTE, bytes);
          gl.bindTexture(gl.TEXTURE_2D, null);
          hasFft = true;
          dirty = true;
          ctx.requestFrame();
        });
      }

      unsubscribe = ctx.store.subscribe(() => {
        dirty = true;
        dispatchFft();
        ctx?.requestFrame();
      });
      dispatchFft();
    },
    render(_frame: LabFrame) {
      if (!ctx?.surface || !program || !ctx.surface.begin()) return;
      syncAnatomy();
      const gl = ctx.surface.gl;
      const p = ctx.store.get();
      gl.useProgram(program);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, fftTex);
      if (locs.uFftTex) gl.uniform1i(locs.uFftTex, 0);
      if (locs.uRes) gl.uniform2f(locs.uRes, ctx.surface.width, ctx.surface.height);
      if (locs.uHasFft) gl.uniform1f(locs.uHasFft, hasFft ? 1.0 : 0.0);
      if (locs.uBlades) gl.uniform1f(locs.uBlades, p.blades);
      if (locs.uFNumber) gl.uniform1f(locs.uFNumber, p.fNumber);
      if (locs.uRoundness) gl.uniform1f(locs.uRoundness, p.roundness);
      if (locs.uSpherical) gl.uniform1f(locs.uSpherical, p.spherical);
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
      fftTex = null;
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
      ctx?.pixel?.dispose('ch3.iris-bokeh');
      program = null;
      fftTex = null;
      ctx = null;
    },
  };
}
