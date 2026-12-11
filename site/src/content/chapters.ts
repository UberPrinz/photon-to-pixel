import type { Chapter } from '@ptp/lab-contract';
import type { I18nKey } from '../i18n/zh';

export interface ChapterMeta {
  readonly number: Chapter;
  readonly slug: string;
  readonly code: string;
  readonly titleKey: I18nKey;
  readonly subKey: I18nKey;
  readonly labsCount: number;
  readonly figures: readonly string[];
  readonly implemented: boolean;
}

export const CHAPTERS: readonly ChapterMeta[] = [
  {
    number: 1,
    slug: 'ch01-light-vision',
    code: '01',
    titleKey: 'ch.1.title',
    subKey: 'ch.1.sub',
    labsCount: 2,
    figures: [],
    implemented: true,
  },
  {
    number: 2,
    slug: 'ch02-lens-optics',
    code: '02',
    titleKey: 'ch.2.title',
    subKey: 'ch.2.sub',
    labsCount: 5,
    figures: ['fig21-bench'],
    implemented: true,
  },
  {
    number: 3,
    slug: 'ch03-aperture-af-is',
    code: '03',
    titleKey: 'ch.3.title',
    subKey: 'ch.3.sub',
    labsCount: 3,
    figures: ['fig31-iris', 'fig32-pdaf', 'fig33-ibis'],
    implemented: true,
  },
  {
    number: 4,
    slug: 'ch04-exposure-shutter',
    code: '04',
    titleKey: 'ch.4.title',
    subKey: 'ch.4.sub',
    labsCount: 3,
    figures: ['fig42-shutter'],
    implemented: false,
  },
  {
    number: 5,
    slug: 'ch05-cmos-sensor',
    code: '05',
    titleKey: 'ch.5.title',
    subKey: 'ch.5.sub',
    labsCount: 2,
    figures: ['fig51-cmos'],
    implemented: false,
  },
  {
    number: 6,
    slug: 'ch06-raw-isp-frontend',
    code: '06',
    titleKey: 'ch.6.title',
    subKey: 'ch.6.sub',
    labsCount: 3,
    figures: [],
    implemented: false,
  },
  {
    number: 7,
    slug: 'ch07-color-reconstruction',
    code: '07',
    titleKey: 'ch.7.title',
    subKey: 'ch.7.sub',
    labsCount: 4,
    figures: [],
    implemented: false,
  },
  {
    number: 8,
    slug: 'ch08-computational-hdr',
    code: '08',
    titleKey: 'ch.8.title',
    subKey: 'ch.8.sub',
    labsCount: 4,
    figures: [],
    implemented: false,
  },
  {
    number: 9,
    slug: 'ch09-codec-display',
    code: '09',
    titleKey: 'ch.9.title',
    subKey: 'ch.9.sub',
    labsCount: 4,
    figures: ['fig94-subpixel'],
    implemented: false,
  },
] as const;

export function getChapterMeta(slug: string): ChapterMeta | undefined {
  return CHAPTERS.find((c) => c.slug === slug);
}
