import type { ShaderKernelRegistry } from '../spec.ts';
import { bilateralFilter } from '../../../physics/src/display/denoiseSharpen.ts';
import { applyWeightedGainMap } from '../../../physics/src/display/gainMap.ts';
import {
  acesFilmic, AGX_INSET, AGX_MAX_EV, AGX_MIN_EV, AGX_OUTSET, agxTonemap, pqEotf_nits, srgbOetf,
} from '../../../physics/src/display/toneMapping.ts';
import { rgbToYcbcr_DN } from '../../../physics/src/display/ycbcrSubsample.ts';
import { transposeMatrix } from '../../../physics/src/isp/colorMatrix.ts';
import type { Matrix3 } from '../../../physics/src/isp/colorMatrix.ts';

// GLSL mat3 constructors take columns. The CPU tables store rows.
const mat3 = (matrix: Matrix3) => `mat3(${transposeMatrix(matrix).flat().join(', ')})`;

export const display: ShaderKernelRegistry = {
  ptp_bilateral_filter: {
    id: 'ptp_bilateral_filter', group: 'display',
    glsl: /* glsl */ `
float ptp_bilateral_filter(highp sampler2D source, ivec2 pixel, int radius, float sigmaPx, float sigmaRange) {
  ivec2 size = textureSize(source, 0);
  float center = texelFetch(source, pixel, 0).r;
  float sum = 0.0, weights = 0.0;
  ivec2 extent = ivec2(size.x == 1 ? 0 : radius, size.y == 1 ? 0 : radius);
  for (int y = -extent.y; y <= extent.y; ++y) {
    for (int x = -extent.x; x <= extent.x; ++x) {
      ivec2 p = clamp(pixel + ivec2(x, y), ivec2(0), size - 1);
      float value = texelFetch(source, p, 0).r;
      float delta = (value - center) / sigmaRange;
      float weight = exp(-0.5 * (float(x*x + y*y) / (sigmaPx * sigmaPx) + delta * delta));
      sum += weight * value;
      weights += weight;
    }
  }
  return sum / weights;
}
`,
    reference: (w, h, x, y, radius, spatial, range, ...samples) =>
      bilateralFilter(samples, w!, h!, radius!, spatial!, range!)[y! * w! + x!]!,
  },
  ptp_aces_filmic: {
    id: 'ptp_aces_filmic', group: 'display',
    glsl: /* glsl */ `
float ptp_aces_filmic(float x) {
  return clamp(x * (2.51 * x + 0.03) / (x * (2.43 * x + 0.59) + 0.14), 0.0, 1.0);
}
vec3 ptp_aces_filmic(vec3 rgb) {
  return vec3(ptp_aces_filmic(rgb.r), ptp_aces_filmic(rgb.g), ptp_aces_filmic(rgb.b));
}
`,
    reference: acesFilmic,
  },
  ptp_agx_tonemap: {
    id: 'ptp_agx_tonemap', group: 'display',
    glsl: /* glsl */ `
vec3 ptp_agx_tonemap(vec3 rgb) {
  const mat3 inset = ${mat3(AGX_INSET)};
  const mat3 outset = ${mat3(AGX_OUTSET)};
  const float minEV = ${AGX_MIN_EV};
  const float maxEV = ${AGX_MAX_EV};
  vec3 t = (clamp(log2(max(inset * rgb, vec3(1e-10))), minEV, maxEV) - minEV) / (maxEV - minEV);
  vec3 curve = (((((15.5 * t - 40.14) * t + 31.96) * t - 6.868) * t + 0.4298) * t + 0.1191) * t - 0.00232;
  return pow(clamp(outset * curve, 0.0, 1.0), vec3(2.2));
}
`,
    reference: (r, g, b) => agxTonemap([r!, g!, b!]),
  },
  ptp_srgb_oetf: {
    id: 'ptp_srgb_oetf', group: 'display',
    glsl: /* glsl */ `
float ptp_srgb_oetf(float x) {
  return x <= 0.0031308 ? 12.92 * x : 1.055 * pow(x, 1.0 / 2.4) - 0.055;
}
vec3 ptp_srgb_oetf(vec3 rgb) {
  return vec3(ptp_srgb_oetf(rgb.r), ptp_srgb_oetf(rgb.g), ptp_srgb_oetf(rgb.b));
}
`,
    reference: srgbOetf,
  },
  ptp_pq_eotf: {
    id: 'ptp_pq_eotf', group: 'display',
    glsl: /* glsl */ `
float ptp_pq_eotf(float encoded) {
  float p = pow(clamp(encoded, 0.0, 1.0), 32.0 / 2523.0);
  return 10000.0 * pow(max(0.0, p - 3424.0 / 4096.0) / (2413.0 / 128.0 - (2392.0 / 128.0) * p),
    16384.0 / 2610.0);
}
`,
    reference: pqEotf_nits,
  },
  ptp_rgb_to_ycbcr_601: {
    id: 'ptp_rgb_to_ycbcr_601', group: 'display',
    glsl: /* glsl */ `
vec3 ptp_rgb_to_ycbcr_601(vec3 rgbDN) {
  float y = dot(rgbDN, vec3(0.299, 0.587, 0.114));
  return vec3(y, 128.0 + (rgbDN.b - y) / 1.772, 128.0 + (rgbDN.r - y) / 1.402);
}
`,
    reference: (r, g, b) => rgbToYcbcr_DN([r!, g!, b!]),
  },
  ptp_gainmap_apply: {
    id: 'ptp_gainmap_apply', group: 'display',
    glsl: /* glsl */ `
float ptp_gainmap_apply(float base, float gain, float weight, vec2 stops, float gamma, vec2 offsets) {
  float logGain = mix(stops.x, stops.y, pow(clamp(gain, 0.0, 1.0), 1.0 / gamma));
  return (base + offsets.x) * exp2(logGain * weight) - offsets.y;
}
float ptp_gainmap_weight(float headroom, vec2 headroomStops) {
  return clamp((log2(headroom) - headroomStops.x) / (headroomStops.y - headroomStops.x), 0.0, 1.0);
}
`,
    reference: (base, gain, weight, min, max, gamma, offsetBase, offsetAlternate) =>
      applyWeightedGainMap(base!, gain!, weight!, { min_stops: min!, max_stops: max!, gamma: gamma!,
        offsetBase: offsetBase!, offsetAlternate: offsetAlternate!, baseHeadroom_stops: 0, alternateHeadroom_stops: 1 }),
  },
};
