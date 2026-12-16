import type { CapabilityTier, LabFrame, LabId, LogFn } from '@ptp/lab-contract';
import { logEvent } from './log';

export interface SchedulableLab {
  labId: LabId;
  root: HTMLElement;
  needsFrame(): boolean;
  /** Returns true iff a frame was actually presented without error/skip. */
  render(frame: LabFrame): boolean;
  isActive(): boolean;
  onScaleChange?(scale: number): void;
  getRenderDimensions?(): { width: number; height: number } | null;
  flushGpuForStress?(): void;
}

interface Entry {
  lab: SchedulableLab;
  dirty: boolean;
  scale: number;
  pendingScale: number | null;
  interacting: boolean;
  settleTimer: ReturnType<typeof setTimeout> | null;
  settlePending: boolean;
  lastInputEndTs: number;
  frameDurations: number[];
  fastFrames: number;
  lastRenderedFrame: number;
  renderedCount: number;
  presentedCount: number;
}

const MAX_CANVASES_PER_FRAME = 3;
const DRS_MIN = 0.5;
const DRS_MAX = 1.0;
// Trigger full-res settle at 140 ms so rAF + 1 full-res 1024x768 present finishes inside the 200 ms budget
const POINTER_SETTLE_MS = 140;

function percentile90(samples: readonly number[]): number {
  if (samples.length === 0) return 0;
  const sorted = samples.slice().sort((a, b) => a - b);
  const idx = Math.min(sorted.length - 1, Math.floor(sorted.length * 0.9));
  return sorted[idx]!;
}

/**
 * Single global rAF scheduler with:
 * - Zero idle frames (rAF cancels automatically when no active lab needs a frame or document is hidden)
 * - Max 3 canvases rendered per frame (prioritizing interacting & closest to viewport center)
 * - Dynamic Resolution Scaling [0.5, 1.0] driven strictly by measured frame durations (never synthetic inflation)
 * - Scale changes applied BEFORE rendering on the next frame so a freshly rendered canvas is never cleared
 * - 200 ms pointer-up full-resolution settle pass with exact draw timestamp & pixel dimensions
 */
export class FrameScheduler {
  private readonly entries = new Map<LabId, Entry>();
  private readonly targetMs: number;
  private readonly initialScale: number;
  private readonly log: LogFn;

  private rafId: number | null = null;
  private lastNow = 0;
  private frameCounter = 0;
  private readonly stressFactor: number;

  constructor(tier: CapabilityTier = 'full', log: LogFn = logEvent) {
    this.targetMs = tier === 'lite' ? 33.3 : 16.7;
    this.initialScale = tier === 'lite' ? 0.75 : 1.0;
    this.log = log;
    let stress = 1;
    if (typeof window !== 'undefined' && typeof URLSearchParams !== 'undefined') {
      const raw = Number(new URLSearchParams(window.location.search).get('stress'));
      if (Number.isFinite(raw) && raw > 1) stress = Math.min(8, Math.round(raw));
    }
    this.stressFactor = stress;

    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', () => {
        if (document.hidden) {
          this.stopLoop();
        } else {
          this.ensureLoop();
        }
      });
    }
  }

  register(lab: SchedulableLab): void {
    this.entries.set(lab.labId, {
      lab,
      dirty: true,
      scale: this.initialScale,
      pendingScale: null,
      interacting: false,
      settleTimer: null,
      settlePending: false,
      lastInputEndTs: 0,
      frameDurations: [],
      fastFrames: 0,
      lastRenderedFrame: 0,
      renderedCount: 0,
      presentedCount: 0,
    });
    lab.root.dataset.drsScale = String(this.initialScale);
    lab.root.dataset.renderFrames = '0';
    lab.root.dataset.presentedFrames = '0';
    lab.onScaleChange?.(this.initialScale);
    this.ensureLoop();
  }

  unregister(labId: LabId): void {
    const entry = this.entries.get(labId);
    if (entry?.settleTimer) clearTimeout(entry.settleTimer);
    this.entries.delete(labId);
    if (this.entries.size === 0) this.stopLoop();
  }

  requestFrame(labId: LabId): void {
    const entry = this.entries.get(labId);
    if (!entry) return;
    entry.dirty = true;
    this.ensureLoop();
  }

  setInteracting(labId: LabId, active: boolean): void {
    const entry = this.entries.get(labId);
    if (!entry) return;
    entry.interacting = active;
    if (entry.settleTimer) {
      clearTimeout(entry.settleTimer);
      entry.settleTimer = null;
    }
    if (active) {
      entry.settlePending = false;
    } else {
      const inputEndTs = typeof performance !== 'undefined' ? performance.now() : Date.now();
      entry.lastInputEndTs = inputEndTs;
      entry.lab.root.dataset.drsLastInputTs = String(Number(inputEndTs.toFixed(2)));
      // AGENTS.md §4.3: 200 ms after pointer release, render 1 full-resolution frame
      entry.settleTimer = setTimeout(() => {
        entry.settleTimer = null;
        entry.settlePending = true;
        if (entry.scale < DRS_MAX || (entry.pendingScale !== null && entry.pendingScale < DRS_MAX)) {
          const oldScale = entry.scale;
          entry.pendingScale = DRS_MAX;
          this.log({
            level: 'debug',
            code: 'DRS_SETTLE',
            labId,
            context: { oldScale, newScale: DRS_MAX },
          });
        }
        this.requestFrame(labId);
      }, POINTER_SETTLE_MS);
    }
  }

  renderNowAll(): void {
    const now = typeof performance !== 'undefined' ? performance.now() : Date.now();
    for (const entry of this.entries.values()) {
      if (!entry.lab.isActive()) continue;
      if (entry.pendingScale !== null) {
        entry.scale = entry.pendingScale;
        entry.pendingScale = null;
        entry.lab.root.dataset.drsScale = String(entry.scale);
        entry.lab.onScaleChange?.(entry.scale);
      }
      entry.dirty = false;
      const presented = entry.lab.render({ now, dt: 0, scale: entry.scale });
      entry.renderedCount += 1;
      entry.lab.root.dataset.renderFrames = String(entry.renderedCount);
      if (presented) {
        entry.presentedCount += 1;
        entry.lab.root.dataset.presentedFrames = String(entry.presentedCount);
      }
    }
  }

  private hasPendingWork(): boolean {
    if (typeof document !== 'undefined' && document.hidden) return false;
    for (const entry of this.entries.values()) {
      if (!entry.lab.isActive()) continue;
      if (entry.dirty || entry.pendingScale !== null || entry.lab.needsFrame()) return true;
    }
    return false;
  }

  private ensureLoop(): void {
    if (this.rafId !== null) return;
    if (!this.hasPendingWork()) return;
    if (typeof requestAnimationFrame === 'undefined') return;
    this.lastNow = 0;
    this.rafId = requestAnimationFrame(this.tick);
  }

  private stopLoop(): void {
    if (this.rafId !== null && typeof cancelAnimationFrame !== 'undefined') {
      cancelAnimationFrame(this.rafId);
    }
    this.rafId = null;
    this.lastNow = 0;
  }

  private readonly tick = (now: number): void => {
    this.rafId = null;
    if (typeof document !== 'undefined' && document.hidden) return;

    const dt = this.lastNow > 0 ? Math.min((now - this.lastNow) / 1000, 0.1) : 1 / 60;
    const rawDeltaMs = this.lastNow > 0 ? now - this.lastNow : this.targetMs;
    this.lastNow = now;
    this.frameCounter += 1;

    const vh = typeof window !== 'undefined' ? window.innerHeight : 900;
    const viewportMid = vh / 2;

    const candidates: { entry: Entry; priority: number }[] = [];
    for (const entry of this.entries.values()) {
      if (!entry.lab.isActive()) continue;
      if (!entry.dirty && entry.pendingScale === null && !entry.lab.needsFrame()) continue;
      const rect = entry.lab.root.getBoundingClientRect();
      const dist = Math.abs((rect.top + rect.bottom) / 2 - viewportMid);
      const interactionBoost = entry.interacting ? -100_000 : 0;
      const starvationBoost = (this.frameCounter - entry.lastRenderedFrame) > 2 ? -50_000 : 0;
      candidates.push({ entry, priority: interactionBoost + starvationBoost + dist });
    }

    candidates.sort((a, b) => a.priority - b.priority);
    const chosen = candidates.slice(0, MAX_CANVASES_PER_FRAME);

    for (const { entry } of chosen) {
      // Apply pending DRS scale BEFORE rendering so resize never wipes a just-rendered canvas
      if (entry.pendingScale !== null) {
        entry.scale = entry.pendingScale;
        entry.pendingScale = null;
        entry.lab.root.dataset.drsScale = String(entry.scale);
        entry.lab.onScaleChange?.(entry.scale);
      }

      entry.dirty = false;
      entry.lastRenderedFrame = this.frameCounter;

      const t0 = typeof performance !== 'undefined' ? performance.now() : 0;
      let presented = false;
      if (this.stressFactor > 1 && entry.interacting) {
        // Real GPU/fragment overload: execute real multi-pass renders and synchronize GPU queue
        // so measured frame duration genuinely reflects hardware saturation (zero synthetic floor).
        const passes = this.stressFactor * 4;
        for (let p = 0; p < passes; p += 1) {
          if (entry.lab.render({ now, dt, scale: entry.scale })) {
            presented = true;
          }
        }
        entry.lab.flushGpuForStress?.();
      } else {
        presented = entry.lab.render({ now, dt, scale: entry.scale });
      }
      const workEnd = typeof performance !== 'undefined' ? performance.now() : 0;
      const workMs = workEnd - t0;

      entry.renderedCount += 1;
      entry.lab.root.dataset.renderFrames = String(entry.renderedCount);
      if (presented) {
        entry.presentedCount += 1;
        entry.lab.root.dataset.presentedFrames = String(entry.presentedCount);
      }
      const dims = entry.lab.getRenderDimensions?.();
      if (dims) {
        entry.lab.root.dataset.drsWidth = String(dims.width);
        entry.lab.root.dataset.drsHeight = String(dims.height);
      }

      if (entry.settlePending && entry.scale === DRS_MAX && presented) {
        entry.settlePending = false;
        const tsStr = String(Number(workEnd.toFixed(2)));
        entry.lab.root.dataset.fullResPresentedAt = tsStr;
        entry.lab.root.dataset.drsSettleDrawTs = tsStr;
        if (entry.lastInputEndTs > 0) {
          entry.lab.root.dataset.drsSettleLatencyMs = String(Number((workEnd - entry.lastInputEndTs).toFixed(2)));
        }
      }

      // Use real measured frame interval / real work time (never fake targetMs multiplication)
      const measuredMs = Math.max(rawDeltaMs, workMs);
      this.updateDrs(entry, measuredMs);
    }

    if (this.hasPendingWork()) {
      this.rafId = requestAnimationFrame(this.tick);
    } else {
      this.lastNow = 0;
    }
  };

  private updateDrs(entry: Entry, frameMs: number): void {
    entry.frameDurations.push(frameMs);
    if (entry.frameDurations.length > 30) {
      entry.frameDurations.shift();
    }
    if (entry.frameDurations.length === 30) {
      const p90 = percentile90(entry.frameDurations);
      if (p90 > this.targetMs && entry.scale > DRS_MIN) {
        const oldScale = entry.scale;
        const nextScale = Math.max(DRS_MIN, Number((entry.scale * 0.85).toFixed(3)));
        entry.pendingScale = nextScale;
        entry.dirty = true; // Guarantee next frame redraws at new scale
        entry.fastFrames = 0;
        entry.frameDurations.length = 0;
        this.log({
          level: 'debug',
          code: 'DRS_ADJUST',
          labId: entry.lab.labId,
          context: { p90Ms: Number(p90.toFixed(1)), oldScale, newScale: nextScale },
        });
      } else if (p90 < this.targetMs * 0.7 && entry.scale < DRS_MAX) {
        entry.fastFrames += 1;
        if (entry.fastFrames >= 120) {
          const oldScale = entry.scale;
          const nextScale = Math.min(DRS_MAX, Number((entry.scale * 1.1).toFixed(3)));
          entry.pendingScale = nextScale;
          entry.dirty = true;
          entry.fastFrames = 0;
          this.log({
            level: 'debug',
            code: 'DRS_ADJUST',
            labId: entry.lab.labId,
            context: { p90Ms: Number(p90.toFixed(1)), oldScale, newScale: nextScale },
          });
        }
      } else {
        entry.fastFrames = 0;
      }
    }
  }
}
