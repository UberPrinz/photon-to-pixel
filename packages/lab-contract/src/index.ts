import type { LabId } from './ids.ts';
import type { PixelClient } from './pixel.ts';
import type { KernelRef } from './golden.ts';
import type { ShaderKernelId } from './shader.ts';

export * from './ids.ts';
export type * from './pixel.ts';
export type * from './golden.ts';
export type * from './shader.ts';
export type { ReferenceShot, ReferenceShotOverrides } from './reference-shot.ts';

export type Chapter = 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9;
export type Locale = 'zh' | 'en';
export type ThemeMode = 'dark' | 'light';
export type CapabilityTier = 'full' | 'lite' | 'static';
export type Theme = ThemeMode;
export type Tier = CapabilityTier;
// Site binds this key parameter to keyof typeof zh at its dictionary boundary.
export type I18nKey = string;
export type Unit = 'nm' | 'um' | 'mm' | 'm' | 'deg' | 'K' | 'eV' | 'pct' | 'EV'
  | 'stops' | 's' | 'ms' | 'e-' | 'DN' | 'dB' | 'lp/mm' | 'cd/m2' | 'lx' | 'x' | 'none';
export type LabState = 'dormant' | 'loading' | 'ready' | 'active' | 'suspended' | 'evicted' | 'fallback';
export type FallbackReason = 'NO_WEBGL2' | 'CHUNK_LOAD' | 'SHADER_COMPILE' | 'CONTEXT_LOST'
  | 'CONTEXT_LOST_REPEAT' | 'LAB_EXCEPTION' | 'WORKER_FAILED';

export type ParamValue = number | string | boolean;
type ParamShape<P> = { [K in keyof P]: ParamValue };

export type ParamDef<V extends ParamValue = ParamValue, Key extends string = I18nKey> =
  V extends number
    ? { type: 'number'; labelKey: Key; default: V; min: number; max: number; step: number;
        unit: Unit; scale?: 'linear' | 'log'; detents?: readonly number[] }
    : V extends string
      ? { type: 'enum'; labelKey: Key; default: V; options: readonly V[]; optionKeys: Record<V, Key> }
      : { type: 'bool'; labelKey: Key; default: V };

export type ParamSpec<V extends ParamValue = ParamValue, Key extends string = I18nKey> =
  // Keep a union of enum literals together as one control.
  [V] extends [string] ? Omit<Extract<ParamDef<string, Key>, { type: 'enum' }>, 'default' | 'options' | 'optionKeys'>
    & { default: V; options: readonly V[]; optionKeys: Record<V, Key> }
    : ParamDef<V, Key>;

export type ReadoutItem<R = Record<string, number>, Key extends string = I18nKey> = {
  [K in Extract<keyof R, string>]: {
    id: K;
    labelKey: Key;
    unit: Unit;
    format: (value: R[K]) => string;
    kernel: KernelRef;
    cites?: readonly string[];
  };
}[Extract<keyof R, string>];
export type ReadoutSpec<R, Key extends string = I18nKey> = ReadoutItem<R, Key>;

export interface PresetDef<P, Key extends string = I18nKey> {
  id: string;
  labelKey: Key;
  values: Partial<P>;
  resetOthers?: boolean;
  tour?: { steps: readonly { atMs: number; values: Partial<P> }[]; loops?: 1 | 2 };
}
export type PresetSpec<P, Key extends string = I18nKey> = PresetDef<P, Key>;

export type LabEngine = 'gl' | 'iso' | 'c2d' | 'px';
export interface LabPosters { dark: string; light: string }

export type LabManifest<
  P extends ParamShape<P> = Record<string, ParamValue>,
  R = Record<string, number>,
  Key extends string = I18nKey,
  Engines extends readonly LabEngine[] = readonly LabEngine[],
> = {
  id: LabId;
  code: `L${number}.${number}`;
  chapter: Chapter;
  titleKey: Key;
  summaryKey: Key;
  params: { [K in keyof P]: ParamSpec<P[K], Key> };
  readouts: readonly [ReadoutItem<R, Key>, ...ReadoutItem<R, Key>[]];
  presets: readonly [PresetDef<P, Key>, PresetDef<P, Key>, PresetDef<P, Key>?];
  derive: (params: Readonly<P>) => R;
  budget: { gpuBytes: number; worker: boolean; previewScale?: number };
} & (
  | { engines: Engines & readonly Exclude<LabEngine, 'gl'>[]; posters?: LabPosters }
  | { engines: Engines; posters: LabPosters }
);

export type LabChangeOrigin = 'input' | 'preset' | 'tour' | 'restore' | 'chain';
export interface LabSnapshot { params: Record<string, unknown> }
export interface LabStateHandoff {
  v: 1;
  ts: number;
  labs: Partial<Record<LabId, LabSnapshot>>;
}
export interface LabStore<P, R> {
  get(): Readonly<P>;
  readouts(): Readonly<R>;
  set(patch: Partial<P>, origin: LabChangeOrigin): void;
  applyPreset(id: string): void;
  reset(): void;
  subscribe(fn: (params: Readonly<P>, readouts: Readonly<R>, changedKeys: readonly (keyof P)[]) => void): () => void;
  snapshot(): LabSnapshot;
  restore(data: unknown): void;
}

export interface LabContext<P, R, Key extends string = I18nKey> {
  labId: LabId;
  root: HTMLElement;
  store: LabStore<P, R>;
  surface: RenderSurface | null;
  pixel: PixelClient | null;
  theme: ThemeMode;
  locale: Locale;
  t: (key: Key) => string;
  tier: CapabilityTier;
  reducedMotion: boolean;
  requestFrame(): void;
  log: LogFn;
}
export interface LabFrame { now: number; dt: number; scale: number }
export interface LabView<P, R, Key extends string = I18nKey> {
  mount(ctx: LabContext<P, R, Key>): void | Promise<void>;
  render(frame: LabFrame): void;
  needsFrame(): boolean;
  onTheme(theme: ThemeMode): void;
  setReducedMotion(on: boolean): void;
  onGpuLost(): void;
  onGpuRestored(): Promise<void>;
  suspend(): void;
  resume(): void;
  dispose(): void;
}

export type GpuStrategy = 'shared-2d' | 'dedicated-gl';
export type GpuState = 'ready' | 'lost' | 'failed';

export interface RenderSurface {
  labId: LabId;
  readonly gl: WebGL2RenderingContext;
  readonly width: number;
  readonly height: number;
  scale: number;
  begin(): boolean;
  end(): void;
  resize(cssW: number, cssH: number): void;
}
export interface GpuSurfaceOptions {
  labId: LabId;
  canvas: HTMLCanvasElement;
  maxDpr?: number;
  blend: 'screen' | 'normal';
}
export interface ProgramSource {
  vs: string;
  fs: string;
  libs: readonly ('iso' | 'ink' | ShaderKernelId)[];
  defines?: Record<string, string | number>;
}
export type ProgramHandle = WebGLProgram;
export type TextureHandle = WebGLTexture;
export type FramebufferHandle = WebGLFramebuffer;
export interface TextureDesc {
  key: string;
  width: number;
  height: number;
  format: 'rgba8' | 'rgba16f' | 'r8' | 'r16f';
  recipe?: (gl: WebGL2RenderingContext, texture: TextureHandle) => void;
}
export interface FramebufferDesc { key: string; color: TextureHandle }
export interface GpuStats {
  strategy: GpuStrategy;
  state: GpuState;
  contexts: number;
  surfaces: number;
  bytes: number;
  byLab: Partial<Record<LabId, number>>;
  lostCount: number;
  renderer: string;
}
export interface GpuHub {
  readonly state: GpuState;
  acquireSurface(o: GpuSurfaceOptions): RenderSurface | null;
  program(key: string, src: ProgramSource): ProgramHandle;
  texture(labId: LabId, desc: TextureDesc): TextureHandle;
  framebuffer(labId: LabId, desc: FramebufferDesc): FramebufferHandle;
  release(labId: LabId): { bytesFreed: number; leaked: number };
  setTheme(block: ThemeBlock): void;
  stats(): GpuStats;
}
export type LinearRgb = readonly [number, number, number];
export interface ThemeBlock {
  uTheme: 0 | 1;
  uPaper: LinearRgb;
  uInk: LinearRgb;
  uAccent: LinearRgb;
  uGlowFloor: number;
  uInkGain: number;
}
export interface IsoGlLayerOptions extends GpuSurfaceOptions {
  hub: GpuHub;
}
export interface AnatomyGlLayer {
  canvasRef: string;
  labId: LabId;
  blend: GpuSurfaceOptions['blend'];
  maxDpr?: number;
}

export type LogLevel = 'debug' | 'info' | 'warn' | 'error';
export interface LogEvent {
  level: LogLevel;
  code: string;
  ts: number;
  labId?: LabId;
  context?: Readonly<Record<string, unknown>>;
}
export type LogFn = (event: Omit<LogEvent, 'ts'>) => void;
export interface PtpDebugApi {
  ready: Promise<void>;
  stats(): GpuStats;
  errors(): LogEvent[];
  dump(): LogEvent[];
}
export interface AnatomyBuildResult {
  svg: string;
  view: { w: number; h: number };
  parts: number;
  liveRefs: Readonly<Record<string, string>>;
  glLayers: readonly AnatomyGlLayer[];
}
