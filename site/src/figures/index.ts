import type { AnatomyBuildResult } from '@ptp/lab-contract';

export type AnatomyFigureName =
  | 'fig00-specimen'
  | 'fig21-bench'
  | 'fig31-iris'
  | 'fig32-pdaf'
  | 'fig33-ibis'
  | 'fig42-shutter'
  | 'fig51-cmos'
  | 'fig94-subpixel';

export interface BuiltAnatomyFigure extends AnatomyBuildResult {
  readonly backSvg?: string;
  readonly frontSvg?: string;
  readonly camera?: unknown;
  readonly projection?: unknown;
}

const cache = new Map<AnatomyFigureName, Promise<BuiltAnatomyFigure>>();

export function loadAnatomyFigure(name: AnatomyFigureName): Promise<BuiltAnatomyFigure> {
  const existing = cache.get(name);
  if (existing) return existing;

  const promise = (async (): Promise<BuiltAnatomyFigure> => {
    switch (name) {
      case 'fig00-specimen':
        return (await import('./fig00-specimen/build.mjs')).build();
      case 'fig21-bench':
        return (await import('./fig21-bench/build.mjs')).build();
      case 'fig31-iris':
        return (await import('./fig31-iris/build.mjs')).build();
      case 'fig32-pdaf':
        return (await import('./fig32-pdaf/build.mjs')).build() as unknown as Promise<BuiltAnatomyFigure>;
      case 'fig33-ibis':
        return (await import('./fig33-ibis/build.mjs')).build();
      case 'fig42-shutter':
        return (await import('./fig42-shutter/build.mjs')).build();
      case 'fig51-cmos':
        return (await import('./fig51-cmos/build.mjs')).build() as unknown as Promise<BuiltAnatomyFigure>;
      case 'fig94-subpixel':
        return (await import('./fig94-subpixel/build.mjs')).build();
      default:
        throw new Error(`Unknown Anatomy figure: ${String(name)}`);
    }
  })();

  cache.set(name, promise);
  return promise;
}
