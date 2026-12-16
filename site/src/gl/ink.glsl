// Photon to Pixel · Dual-Theme Physical Radiance & Light Paper-Ink Contract
// AGENTS.md §5.3:
// - Dark (uTheme == 0): premultiplied additive radiance with exponential roll-off + dither.
// - Light (uTheme == 1): NEVER mix-blend-mode: screen, NEVER naive (1.0 - rgb) inversion.
//   Solves monotonic premultiplied paper-ink via inkFor() from the target color seen on paper.

float ptp_hash12(vec2 p) {
  vec3 q = fract(vec3(p.xyx) * 0.1031);
  q += dot(q, q.yzx + 33.33);
  return fract((q.x + q.y) * q.z);
}

vec3 ptp_linearToSrgb(vec3 lin) {
  vec3 x = max(lin, vec3(0.0));
  vec3 lo = x * 12.92;
  vec3 hi = 1.055 * pow(x, vec3(1.0 / 2.4)) - 0.055;
  return mix(lo, hi, step(vec3(0.0031308), x));
}

vec3 ptp_tonemap(vec3 c, float exposure) {
  return 1.0 - exp(-max(c, vec3(0.0)) * exposure);
}

vec4 ptp_over(vec4 top, vec4 under) {
  return top + under * (1.0 - top.a);
}

// Invert normal premultiplied compositing over paper P:
//   out = premul + P * (1.0 - a) == seen
// Guaranteeing 0 <= premul <= a and exact visual match over Swiss Warm Paper.
vec4 inkFor(vec3 seen, float cover) {
  vec3 paper = max(ptp_linearToSrgb(uPaper.rgb), vec3(0.01));
  vec3 clamped = clamp(seen, vec3(0.0), paper);
  vec3 absorbed = max(vec3(0.0), paper - clamped);
  vec3 req = absorbed / paper;
  float a = clamp(max(max(req.r, max(req.g, req.b)), cover), 0.0, 1.0);
  vec3 premul = clamp(paper * a - absorbed, vec3(0.0), vec3(a));
  return vec4(premul, a);
}

vec4 ptp_ditherPremul(vec4 premul, float phase) {
  float n = (ptp_hash12(gl_FragCoord.xy + fract(phase * 0.61) * 91.0)
           + ptp_hash12(gl_FragCoord.yx * 1.37 + fract(phase * 0.37) * 57.0) - 1.0) / 255.0;
  float gate = smoothstep(0.0, 1.5 / 255.0, premul.a);
  float a = clamp(premul.a + n * gate * 0.5, 0.0, 1.0);
  vec3 rgb = clamp(premul.rgb + n * gate, vec3(0.0), vec3(a));
  return vec4(rgb, a);
}

vec4 ptp_present(vec3 radianceLinear, float alphaCoverage) {
  vec3 rad = max(radianceLinear, vec3(0.0));
  float energy = max(rad.r, max(rad.g, rad.b));

  if (uThemeParams.x < 0.5) {
    // Optical Darkroom: physical additive radiance with roll-off
    vec3 mapped = ptp_tonemap(rad, 1.15);
    vec3 srgb = ptp_linearToSrgb(mapped);
    float a = clamp(max(max(srgb.r, max(srgb.g, srgb.b)), alphaCoverage), 0.0, 1.0);
    return ptp_ditherPremul(vec4(clamp(srgb, vec3(0.0), vec3(a)), a), 0.0);
  }

  // Swiss Warm Paper: monotonic physical ink (saturated chromatic body + luminous core)
  float gain = max(uThemeParams.z, 0.8);
  float m = 1.0 - exp(-energy * gain);
  float onset = smoothstep(0.0, 0.025, m);
  vec3 paper = ptp_linearToSrgb(uPaper.rgb);

  // Extract normalized spectral hue and deepen saturation for printing ink
  vec3 normHue = energy > 1e-5 ? (rad / energy) : vec3(0.65, 0.45, 0.25);
  vec3 hueSrgb = ptp_linearToSrgb(normHue);
  // Rich ink tint derived from physical chromaticity (no naive 1 - rgb inversion)
  vec3 richInk = mix(vec3(0.14, 0.13, 0.12), hueSrgb * 0.78, 0.88);
  // Saturated body transitions to a warm tinted rim and luminous pale core at high energy.
  // Separate highlight color change (`seen`) from ink coverage (`monoCover`) so alpha is
  // strictly monotonic with energy across all single-channel and mixed hues.
  float bodyWeight = smoothstep(0.02, 0.58, m);
  float coreLift = smoothstep(0.68, 0.98, m);
  vec3 bodySeen = mix(paper, richInk, bodyWeight * 0.92);
  vec3 coreTint = mix(hueSrgb, paper, 0.45);
  vec3 seen = mix(bodySeen, coreTint, coreLift * 0.36);

  vec3 bodyAbsorbed = max(vec3(0.0), paper - clamp(bodySeen, vec3(0.0), paper));
  vec3 bodyReqVec = bodyAbsorbed / max(paper, vec3(0.01));
  float bodyReq = max(bodyReqVec.r, max(bodyReqVec.g, bodyReqVec.b));
  float hiCover = max(bodyReq, max(uThemeParams.y, 0.94));
  float monoCover = max(alphaCoverage, mix(bodyReq, hiCover, coreLift));

  vec4 ink = inkFor(seen, monoCover) * onset;
  ink.rgb = min(ink.rgb, vec3(ink.a));
  return ptp_ditherPremul(ink, 0.0);
}
