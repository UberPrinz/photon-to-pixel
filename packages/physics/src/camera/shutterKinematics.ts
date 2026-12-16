import { RAD_PER_DEG } from '../data/constants.ts';

export function focalPlaneShutter(sensorHeight_mm: number, transit_ms: number, exposure_ms: number, flashPulse_ms = 0) {
  const curtainSpeed_m_s = sensorHeight_mm / transit_ms;
  const slitFraction = Math.min(1, exposure_ms / transit_ms);
  return {
    curtainSpeed_m_s, slitFraction, slitWidth_mm: sensorHeight_mm * slitFraction,
    fullyOpen_ms: Math.max(0, exposure_ms - transit_ms),
    xSync_s: (transit_ms + flashPulse_ms) / 1000,
    flashSync: exposure_ms >= transit_ms + flashPulse_ms,
  };
}

export function curtainOpening_mm(
  time_ms: number, sensorHeight_mm: number, transit_ms: number, exposure_ms: number,
) {
  const clamp = (y_mm: number) => Math.min(sensorHeight_mm, Math.max(0, y_mm));
  const speed_mm_ms = sensorHeight_mm / transit_ms;
  return { openFrom_mm: clamp((time_ms - exposure_ms) * speed_mm_ms), openTo_mm: clamp(time_ms * speed_mm_ms) };
}

/** Local ray exposure under EFCS, normalized to the chief ray's exposure. */
export function efcsRayTransmission(slitWidth_mm: number, curtainOffset_mm: number, relativeSlope: number): number {
  return Math.max(0, 1 + curtainOffset_mm * relativeSlope / slitWidth_mm);
}

export function efcsConeDiameter_mm(curtainOffset_mm: number, N: number): number {
  return curtainOffset_mm / N;
}

export function scanExposure_s(rowFraction: number, scan_s: number, exposure_s: number) {
  const start_s = rowFraction * scan_s;
  return { start_s, end_s: start_s + exposure_s };
}

export function rollingShutterSkew(sensorHeight_mm: number, imageSpeed_mm_s: number, scan_s: number) {
  const skew_mm = imageSpeed_mm_s * scan_s;
  return { skew_mm, angle_deg: Math.atan2(skew_mm, sensorHeight_mm) / RAD_PER_DEG };
}

export function flickerBands(sensorHeight_mm: number, scan_s: number, flicker_Hz: number) {
  const periods = scan_s * flicker_Hz;
  return { periods, spacing_mm: periods === 0 ? Infinity : sensorHeight_mm / periods };
}

export function mainsFlicker_Hz(ac_Hz: number): number {
  return 2 * ac_Hz;
}

/** Relative mean brightness across the row's exposure for a sinusoidal light source. */
export function sinusoidalFlicker(
  rowStart_s: number, exposure_s: number, flicker_Hz: number, modulation: number, phase_rad = 0,
): number {
  const halfPhase = Math.PI * flicker_Hz * exposure_s;
  const sinc = halfPhase === 0 ? 1 : Math.sin(halfPhase) / halfPhase;
  return 1 + modulation * sinc * Math.cos(2 * Math.PI * flicker_Hz * rowStart_s + halfPhase + phase_rad);
}

/** Periodic rectangular PWM averaged after integration over the entire row exposure. */
export function pwmFlicker(rowStart_s: number, exposure_s: number, frequency_Hz: number, duty: number): number {
  const start = rowStart_s * frequency_Hz;
  const cycles = exposure_s * frequency_Hz;
  const cumulativeOn = (phase: number) => {
    const whole = Math.floor(phase);
    return whole * duty + Math.min(phase - whole, duty);
  };
  const fraction = start - Math.floor(start);
  return cycles === 0 ? Number(fraction < duty) : (cumulativeOn(fraction + cycles) - cumulativeOn(fraction)) / cycles;
}
