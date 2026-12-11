import type { LabContext, LabFrame, LabView, ThemeMode } from '@ptp/lab-contract';
import { display } from '@ptp/physics';
import { getGpuHub } from '../../runtime/gpu-hub';
import type { I18nKey } from '../../i18n/zh';
import type { DisplayMicroscopeParams, DisplayMicroscopeReadouts } from './manifest';

const VS = `
layout(location = 0) in vec2 aPos;
out vec2 vUv;
void main() {
  vUv = aPos * 0.5 + 0.5;
  gl_Position = vec4(aPos, 0.0, 1.0);
}
`;

// Three-band optical display microscope:
// Top 48%: 40x Subpixel Lattice Microscope (LCD RGB Stripe with backlight leakage vs OLED PenTile Diamond true black!)
// Middle 34%: Twilight Sky Banding Test (8-bit undithered steps vs Void-and-Cluster Blue-Noise Dither vs 10-bit!)
// Bottom 18%: Real-time PWM vs DC Dimming Emission Waveform!
const FS = `
in vec2 vUv;
out vec4 fragColor;

uniform vec2 uRes;
uniform highp sampler2D uBlueNoise;
uniform int uPanel;      // 0: LCD, 1: OLED
uniform int uDither;     // 0: 8-bit none, 1: 8-bit blue-noise, 2: 10-bit
uniform float uZoom;
uniform float uPwmHz;
uniform float uBright;

vec3 quantizeSky(vec3 sky, int mode, vec2 fragCoord) {
  // Exaggerate quantization to 5-bit-equivalent perceptual band contrast on narrow twilight ramp so 8-bit banding vs blue-noise debanding is unmistakable on all monitors!
  float levels = mode == 2 ? 255.0 : 20.0;
  float bn = texture(uBlueNoise, fract(fragCoord / 32.0)).r - 0.5;
  float noise = mode == 1 ? bn : 0.0;
  return clamp(floor(sky * levels + noise + 0.5) / levels, 0.0, 1.0);
}

void main() {
  vec2 uv = vec2(vUv.x, 1.0 - vUv.y);
  vec3 col = vec3(0.0);

  if (uv.y < 0.48) {
    // --- TOP: 40x SUBPIXEL MICROSCOPE (left = white/warm highlight, right = pure black dark-field test!) ---
    vec2 subUv = vec2(uv.x, uv.y / 0.48);
    float aspect = uRes.x / max(uRes.y * 0.48, 1.0);
    float cellsY = mix(28.0, 6.0, clamp((uZoom - 4.0) / 36.0, 0.0, 1.0));
    vec2 grid = vec2(subUv.x * cellsY * aspect, subUv.y * cellsY);
    vec2 cellId = floor(grid);
    vec2 f = fract(grid);

    // Target pixel color across X: Warm gold -> Pure white -> Deep night black (right 35% tests black floor!)
    vec3 drive;
    if (subUv.x < 0.34) drive = vec3(1.0, 0.86, 0.14); // Yellow = R + G subpixels lit, B dark!
    else if (subUv.x < 0.66) drive = vec3(1.0, 1.0, 1.0); // Pure White = R + G + B lit
    else drive = vec3(0.0, 0.0, 0.0); // Pure Black dark-field test

    if (uPanel == 0) {
      // LCD RGB Vertical Stripe + continuous backlight leakage in dark field!
      float rMask = smoothstep(0.04, 0.08, f.x) * (1.0 - smoothstep(0.28, 0.32, f.x)) * smoothstep(0.06, 0.11, f.y) * (1.0 - smoothstep(0.89, 0.94, f.y));
      float gMask = smoothstep(0.36, 0.40, f.x) * (1.0 - smoothstep(0.60, 0.64, f.x)) * smoothstep(0.06, 0.11, f.y) * (1.0 - smoothstep(0.89, 0.94, f.y));
      float bMask = smoothstep(0.68, 0.72, f.x) * (1.0 - smoothstep(0.92, 0.96, f.x)) * smoothstep(0.06, 0.11, f.y) * (1.0 - smoothstep(0.89, 0.94, f.y));
      float leak = 0.095 * uBright; // Visible IPS dark-field gray glow from always-on backlight!
      col = vec3(
        (drive.r * 0.9 + leak) * rMask + leak * 0.35,
        (drive.g * 0.9 + leak) * gMask + leak * 0.35,
        (drive.b * 0.9 + leak) * bMask + leak * 0.42
      );
    } else {
      // OLED PenTile Diamond Matrix: double-density small Green ovals + checkerboard shared Red/Blue diamonds, ZERO leakage in black!
      vec2 dg = (f - vec2(0.5, 0.25)) / vec2(0.22, 0.19);
      float gMask = 1.0 - smoothstep(0.82, 1.02, length(dg));
      bool isBlue = mod(cellId.x + cellId.y, 2.0) > 0.5;
      vec2 drb = abs(f - vec2(0.5, 0.72));
      float diamond = drb.x / (isBlue ? 0.42 : 0.36) + drb.y / (isBlue ? 0.25 : 0.22);
      float rbMask = 1.0 - smoothstep(0.85, 1.05, diamond);
      col = vec3(
        isBlue ? 0.0 : drive.r * rbMask,
        drive.g * gMask,
        isBlue ? drive.b * rbMask : 0.0
      );
    }
  } else if (uv.y < 0.82) {
    // --- MIDDLE: TWILIGHT SKY GRADIENT BANDING vs BLUE-NOISE DITHERING ---
    float t = uv.x;
    vec3 sky = mix(vec3(0.05, 0.08, 0.20), vec3(0.32, 0.50, 0.76), t);
    col = quantizeSky(sky, uDither, gl_FragCoord.xy);
  } else {
    // --- BOTTOM: PWM vs DC DIMMING OSCILLOSCOPE WAVEFORM ---
    vec2 wUv = vec2(uv.x, (uv.y - 0.82) / 0.18);
    col = vec3(0.05, 0.07, 0.11);
    float targetY;
    if (uPanel == 0) {
      // LCD DC dimming: flat steady luminance line proportional to brightness
      targetY = 0.85 - 0.65 * uBright;
    } else {
      // OLED PWM square wave whose frequency scales with uPwmHz and duty cycle equals uBright
      float cycles = mix(3.0, 22.0, clamp((uPwmHz - 240.0) / 2160.0, 0.0, 1.0));
      float phase = fract(wUv.x * cycles);
      float on = phase < uBright ? 1.0 : 0.0;
      targetY = mix(0.84, 0.18, on);
    }
    float wave = 1.0 - smoothstep(0.03, 0.09, abs(wUv.y - targetY));
    float fill = wUv.y > targetY ? 0.16 : 0.0;
    vec3 traceCol = uPanel == 0 ? vec3(0.22, 0.78, 1.0) : vec3(0.96, 0.68, 0.20);
    col += traceCol * (wave * 0.95 + fill);
  }

  // Crisp section dividers
  float d1 = 1.0 - smoothstep(0.6, 1.6, abs(uv.y - 0.48) * uRes.y);
  float d2 = 1.0 - smoothstep(0.6, 1.6, abs(uv.y - 0.82) * uRes.y);
  col = mix(col, vec3(0.95, 0.72, 0.26), max(d1, d2) * 0.8);

  fragColor = ptp_ditherPremul(vec4(col, 1.0), 0.0);
}
`;

export function createView(): LabView<DisplayMicroscopeParams, DisplayMicroscopeReadouts, I18nKey> {
  let ctx: LabContext<DisplayMicroscopeParams, DisplayMicroscopeReadouts, I18nKey> | null = null;
  let program: WebGLProgram | null = null;
  let bnTex: WebGLTexture | null = null;
  let locs: Record<string, WebGLUniformLocation | null> = {};
  let dirty = true;
  let unsubscribe: (() => void) | null = null;
  let resizeObs: ResizeObserver | null = null;

  const compile = () => {
    if (!ctx?.surface) return;
    const hub = getGpuHub();
    program = hub.program('ch9.display-microscope.v1', {
      vs: VS,
      fs: FS,
      libs: ['ink'],
    });
    // Generate true Void-and-Cluster Blue-Noise mask via @ptp/physics display.blueNoiseMask(32, 1)
    const mask = display.blueNoiseMask(32, 1);
    const bytes = new Uint8Array(32 * 32);
    for (let i = 0; i < mask.length; i += 1) {
      bytes[i] = Math.max(0, Math.min(255, Math.round((mask[i]! + 0.5) * 255)));
    }
    bnTex = hub.texture('ch9.display-microscope', {
      key: 'blue-noise-32',
      width: 32,
      height: 32,
      format: 'r8',
      recipe(gl, tex) {
        gl.bindTexture(gl.TEXTURE_2D, tex);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.REPEAT);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.REPEAT);
        gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
        gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, 32, 32, gl.RED, gl.UNSIGNED_BYTE, bytes);
      },
    });

    const gl = ctx.surface.gl;
    locs = {
      uRes: gl.getUniformLocation(program, 'uRes'),
      uBlueNoise: gl.getUniformLocation(program, 'uBlueNoise'),
      uPanel: gl.getUniformLocation(program, 'uPanel'),
      uDither: gl.getUniformLocation(program, 'uDither'),
      uZoom: gl.getUniformLocation(program, 'uZoom'),
      uPwmHz: gl.getUniformLocation(program, 'uPwmHz'),
      uBright: gl.getUniformLocation(program, 'uBright'),
    };
  };

  // Highlight active panel side inside the mounted Fig 9.4 Anatomy SVG!
  const syncAnatomy = () => {
    if (!ctx) return;
    const p = ctx.store.get();
    const isLcd = p.panel === 'lcd';
    const lcdParts = ctx.root.querySelectorAll<SVGGElement>('[data-part^="lcd."]');
    const oledParts = ctx.root.querySelectorAll<SVGGElement>('[data-part^="oled."]');
    lcdParts.forEach((el) => {
      el.style.opacity = isLcd ? '1' : '0.60';
    });
    oledParts.forEach((el) => {
      el.style.opacity = isLcd ? '0.60' : '1';
    });
  };

  return {
    mount(labCtx) {
      ctx = labCtx;
      compile();
      const glCanvas = ctx.root.querySelector<HTMLCanvasElement>('[data-lab-canvas]');
      if (glCanvas && ctx.surface && typeof ResizeObserver !== 'undefined') {
        const sync = () => {
          const r = glCanvas.getBoundingClientRect();
          if (r.width > 0 && r.height > 0) {
            ctx?.surface?.resize(r.width, r.height);
            dirty = true;
            ctx?.requestFrame();
          }
        };
        resizeObs = new ResizeObserver(sync);
        resizeObs.observe(glCanvas);
        sync();
      }
      unsubscribe = ctx.store.subscribe(() => {
        dirty = true;
        ctx?.requestFrame();
      });
    },
    render(_frame: LabFrame) {
      if (!ctx) return;
      syncAnatomy();
      if (!ctx.surface || !program || !bnTex || !ctx.surface.begin()) {
        dirty = false;
        return;
      }
      const gl = ctx.surface.gl;
      const p = ctx.store.get();
      const ditherIdx = p.dither === 'none-8bit' ? 0 : p.dither === 'bluenoise-8bit' ? 1 : 2;

      gl.useProgram(program);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, bnTex);
      if (locs.uBlueNoise) gl.uniform1i(locs.uBlueNoise, 0);
      if (locs.uRes) gl.uniform2f(locs.uRes, ctx.surface.width, ctx.surface.height);
      if (locs.uPanel) gl.uniform1i(locs.uPanel, p.panel === 'lcd' ? 0 : 1);
      if (locs.uDither) gl.uniform1i(locs.uDither, ditherIdx);
      if (locs.uZoom) gl.uniform1f(locs.uZoom, p.zoom_x);
      if (locs.uPwmHz) gl.uniform1f(locs.uPwmHz, p.pwmHz);
      if (locs.uBright) gl.uniform1f(locs.uBright, p.brightness_pct / 100);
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
      bnTex = null;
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
      bnTex = null;
      ctx = null;
    },
  };
}
