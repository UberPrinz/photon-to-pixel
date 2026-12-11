import { RAD_PER_DEG } from '../data/constants.ts';

export interface Reflectance {
  readonly Rs: number;
  readonly Rp: number;
  readonly Ravg: number;
}

function reflectance(Rs: number, Rp: number): Reflectance {
  return { Rs, Rp, Ravg: (Rs + Rp) / 2 };
}

export function brewsterAngle_deg(nIncident: number, nTransmitted: number): number {
  return Math.atan2(nTransmitted, nIncident) / RAD_PER_DEG;
}

export function fresnelDielectric(angle_deg: number, nIncident: number, nTransmitted: number): Reflectance {
  if (nIncident === nTransmitted) return reflectance(0, 0);
  const angle_rad = angle_deg * RAD_PER_DEG;
  const sinTransmitted = nIncident * Math.sin(angle_rad) / nTransmitted;
  if (Math.abs(sinTransmitted) >= 1) return reflectance(1, 1);
  const ci = Math.cos(angle_rad);
  const ct = Math.sqrt(1 - sinTransmitted ** 2);
  const s = (nIncident * ci - nTransmitted * ct) / (nIncident * ci + nTransmitted * ct);
  const p = (nTransmitted * ci - nIncident * ct) / (nTransmitted * ci + nIncident * ct);
  return reflectance(s * s, p * p);
}

/** Exact absorbing half-space with a real incident index and n + i*k in the conductor. */
export function fresnelConductor(angle_deg: number, n: number, k: number, nIncident = 1): Reflectance {
  if (k === 0) return fresnelDielectric(angle_deg, nIncident, n);
  const eta = n / nIncident;
  const etaK = k / nIncident;
  const angle_rad = angle_deg * RAD_PER_DEG;
  const c = Math.cos(angle_rad);
  const s2 = Math.sin(angle_rad) ** 2;
  const real = eta ** 2 - etaK ** 2 - s2;
  const magnitude = Math.hypot(real, 2 * eta * etaK);
  const a = Math.sqrt((magnitude + real) / 2);
  const Rs = (magnitude + c * c - 2 * a * c) / (magnitude + c * c + 2 * a * c);
  const base = magnitude * c * c + s2 * s2;
  const delta = 2 * a * c * s2;
  return reflectance(Rs, Rs * (base - delta) / (base + delta));
}
