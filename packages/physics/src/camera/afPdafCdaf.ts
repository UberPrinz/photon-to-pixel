export function afFNumber(exitPupilDistance_mm: number, pupilBaseline_mm: number): number {
  return exitPupilDistance_mm / pupilBaseline_mm;
}

export function pdafDisparity_um(defocus_mm: number, N_af: number): number {
  return defocus_mm * 1000 / N_af;
}

export function pdafDefocus_mm(disparity_um: number, N_af: number): number {
  return disparity_um * N_af / 1000;
}

/** Mean SAD uses the same central support for every shift. Tracks right[x + shift]. */
export function pdafMatch_px(left: ArrayLike<number>, right: ArrayLike<number>, maxShift_px: number) {
  const end = left.length - maxShift_px;
  if (left.length !== right.length || !Number.isInteger(maxShift_px)
      || maxShift_px < 0 || end <= maxShift_px) throw new RangeError('PDAF_SUPPORT');
  const cost = (shift_px: number) => {
    let sum = 0;
    for (let x = maxShift_px; x < end; x += 1) sum += Math.abs(left[x]! - right[x + shift_px]!);
    return sum / (end - maxShift_px);
  };
  let best = 0;
  let error = cost(best);
  for (let shift = 1; shift <= maxShift_px; shift += 1) {
    for (const candidate of [-shift, shift]) {
      const candidateError = cost(candidate);
      if (candidateError < error) {
        best = candidate;
        error = candidateError;
      }
    }
  }
  if (Math.abs(best) === maxShift_px) return { disparity_px: best, error };
  const a = cost(best - 1);
  const c = cost(best + 1);
  const curvature = a - 2 * error + c;
  return { disparity_px: best + (curvature > 0 ? (a - c) / (2 * curvature) : 0), error };
}

/** Dual Pixel supports rows. Two independent 2×2 OCL projections support both axes. */
export function oclDisparity_px(
  left: ArrayLike<number>, right: ArrayLike<number>, top: ArrayLike<number>, bottom: ArrayLike<number>, maxShift_px: number,
) {
  return { horizontal: pdafMatch_px(left, right, maxShift_px), vertical: pdafMatch_px(top, bottom, maxShift_px) };
}

export function cdafFocusScores(luma: ArrayLike<number>, width_px: number, height_px: number) {
  if (luma.length !== width_px * height_px) throw new RangeError('FOCUS_BUFFER');
  let sobelEnergy = 0;
  let laplacianSum = 0;
  let laplacianSq = 0;
  let modifiedLaplacian = 0;
  let count = 0;
  for (let y = 1; y < height_px - 1; y += 1) {
    for (let x = 1; x < width_px - 1; x += 1) {
      const i = y * width_px + x;
      const top = i - width_px;
      const bottom = i + width_px;
      const dx = luma[top + 1]! - luma[top - 1]! + 2 * (luma[i + 1]! - luma[i - 1]!)
        + luma[bottom + 1]! - luma[bottom - 1]!;
      const dy = luma[bottom - 1]! - luma[top - 1]! + 2 * (luma[bottom]! - luma[top]!)
        + luma[bottom + 1]! - luma[top + 1]!;
      const lx = luma[i - 1]! + luma[i + 1]! - 2 * luma[i]!;
      const ly = luma[top]! + luma[bottom]! - 2 * luma[i]!;
      sobelEnergy += dx * dx + dy * dy;
      laplacianSum += lx + ly;
      laplacianSq += (lx + ly) ** 2;
      modifiedLaplacian += Math.abs(lx) + Math.abs(ly);
      count += 1;
    }
  }
  return {
    tenengrad: sobelEnergy, modifiedLaplacian,
    laplacianVariance: count ? Math.max(0, laplacianSq / count - (laplacianSum / count) ** 2) : 0,
  };
}

export interface FocusSearch {
  readonly measuredPosition_mm: number;
  readonly score: number;
  readonly step_mm: number;
  readonly direction: -1 | 1;
}

/** The caller evaluates the next position on the next frame. */
export function cdafHillStep(
  previous: FocusSearch, position_mm: number, score: number,
  min_mm: number, max_mm: number, minStep_mm: number,
) {
  const improving = score > previous.score;
  const bestPosition_mm = improving ? position_mm : previous.measuredPosition_mm;
  const step_mm = improving ? previous.step_mm : Math.max(minStep_mm, previous.step_mm / 2);
  let direction = improving ? previous.direction : -previous.direction as -1 | 1;
  const atLimit = direction === 1 ? bestPosition_mm >= max_mm : bestPosition_mm <= min_mm;
  if (atLimit) direction = -direction as -1 | 1;
  const locked = !improving && previous.step_mm <= minStep_mm;
  const nextPosition_mm = locked ? bestPosition_mm : Math.min(max_mm, Math.max(min_mm, bestPosition_mm + direction * step_mm));
  return {
    nextPosition_mm, locked,
    state: { measuredPosition_mm: bestPosition_mm, score: improving ? score : previous.score, step_mm, direction },
  };
}

/** Unit-step response of a second-order actuator initially at rest. */
export function focusMotorPosition_mm(
  time_s: number, start_mm: number, target_mm: number, naturalFrequency_rad_s: number, dampingRatio: number,
): number {
  if (time_s <= 0 || naturalFrequency_rad_s === 0) return start_mm;
  const t = naturalFrequency_rad_s * time_s;
  let residual: number;
  if (Math.abs(dampingRatio - 1) < 1e-8) {
    residual = Math.exp(-t) * (1 + t);
  } else if (dampingRatio < 1) {
    const d = Math.sqrt(1 - dampingRatio ** 2);
    residual = Math.exp(-dampingRatio * t) * (Math.cos(d * t) + dampingRatio / d * Math.sin(d * t));
  } else {
    const d = Math.sqrt(dampingRatio ** 2 - 1);
    const fast = dampingRatio + d;
    const slow = 1 / fast;
    residual = (fast * Math.exp(-slow * t) - slow * Math.exp(-fast * t)) / (2 * d);
  }
  return start_mm + (target_mm - start_mm) * (1 - residual);
}
