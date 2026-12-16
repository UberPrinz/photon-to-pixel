import type { Locale } from '@ptp/lab-contract';
import { zh, type I18nKey } from './zh';
import { en } from './en';

export type { I18nKey };
export { zh, en };

const DICTS: Record<Locale, Record<I18nKey, string>> = { zh, en };

export function getTranslator(locale: Locale): (key: I18nKey) => string {
  const dict = DICTS[locale];
  return (key: I18nKey) => dict[key];
}

export function withBase(path: string, baseUrl: string = import.meta.env.BASE_URL): string {
  const cleanBase = baseUrl.endsWith('/') ? baseUrl : `${baseUrl}/`;
  const cleanPath = path.startsWith('/') ? path.slice(1) : path;
  return `${cleanBase}${cleanPath}`;
}

export function mirrorPath(pathname: string, targetLocale: Locale, baseUrl: string = import.meta.env.BASE_URL): string {
  const cleanBase = baseUrl.endsWith('/') ? baseUrl : `${baseUrl}/`;
  let rel = pathname;
  if (cleanBase !== '/' && rel.startsWith(cleanBase)) {
    rel = `/${rel.slice(cleanBase.length)}`;
  }
  if (!rel.startsWith('/')) rel = `/${rel}`;
  const isEn = rel === '/en' || rel === '/en/' || rel.startsWith('/en/');
  const stripped = isEn ? (rel.replace(/^\/en(?=\/|$)/, '') || '/') : rel;
  const normalized = /^\/404(?:\.html|\/)?$/.test(stripped) ? '/' : stripped;
  const targetRel = targetLocale === 'en'
    ? (normalized === '/' ? '/en/' : `/en${normalized}`)
    : normalized;
  return withBase(targetRel, cleanBase);
}
