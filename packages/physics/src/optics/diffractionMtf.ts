const J1_FIRST_ZERO = 3.8317059702075125;

/** J1 power series, periodic quadrature, and large-argument Hankel expansion. */
export function besselJ1(x: number): number {
  const a = Math.abs(x);
  if (!Number.isFinite(a)) return NaN;
  if (a <= 8) {
    let term = x / 2;
    let sum = term;
    for (let k = 1; k <= 32; k += 1) {
      term *= -(x * x) / (4 * k * (k + 1));
      sum += term;
      if (Math.abs(term) <= Number.EPSILON * Math.abs(sum)) break;
    }
    return sum;
  }
  if (a < 32) {
    let sum = 0;
    // Periodic trapezoid rule for cos(t - a sin(t)); 96 samples resolve this interval.
    for (let i = 0; i < 96; i += 1) {
      const t = 2 * Math.PI * i / 96;
      sum += Math.cos(t - a * Math.sin(t));
    }
    return Math.sign(x) * sum / 96;
  }
  let p = 1;
  let q = 0;
  let term = 1;
  for (let k = 1; k <= 24; k += 1) {
    term *= (4 - (2 * k - 1) ** 2) / (8 * k * a);
    switch (k % 4) {
      case 0: p += term; break;
      case 1: q += term; break;
      case 2: p -= term; break;
      case 3: q -= term; break;
    }
  }
  // Expand cos(x - 3π/4) and sin(x - 3π/4) without rounding the phase before trig.
  const sin = Math.sin(a);
  const cos = Math.cos(a);
  return Math.sign(x) * (p * (sin - cos) + q * (sin + cos)) / Math.sqrt(Math.PI) / Math.sqrt(a);
}

export function airyIntensityAtPhase(phase_rad: number): number {
  return phase_rad === 0 ? 1 : (besselJ1(phase_rad) / (phase_rad / 2)) ** 2;
}

export function airyIntensity(radius_um: number, wavelength_nm: number, fNumber: number): number {
  return airyIntensityAtPhase(Math.PI * radius_um * 1000 / (wavelength_nm * fNumber));
}

export function airyRadius_um(wavelength_nm: number, fNumber: number): number {
  return J1_FIRST_ZERO / Math.PI * wavelength_nm * 1e-3 * fNumber;
}

export function diffractionCutoff_lp_mm(wavelength_nm: number, fNumber: number): number {
  return 1e6 / (wavelength_nm * fNumber);
}

export function circularMtf(normalizedFrequency: number): number {
  const u = Math.abs(normalizedFrequency);
  if (u >= 1) return 0;
  const delta = 1 - u;
  // Near cutoff the two terms of the closed form nearly cancel.
  if (delta < .001) {
    return 4 * Math.SQRT2 / Math.PI * delta ** 1.5
      * (2 / 3 - delta * (1 / 10 + delta * (1 / 112 + delta / 576)));
  }
  return 2 / Math.PI * (Math.acos(u) - u * Math.sqrt((1 - u) * (1 + u)));
}

export function diffractionMtf(frequency_lp_mm: number, wavelength_nm: number, fNumber: number): number {
  return circularMtf(frequency_lp_mm / diffractionCutoff_lp_mm(wavelength_nm, fNumber));
}
