/**
 * Safe Web Storage helpers.
 * Wraps even the `window.localStorage` / `window.sessionStorage` property getter
 * inside try/catch because strict privacy modes & sandboxed iframes throw SecurityError
 * on property access before `.getItem` is even called.
 */

export function safeLocalGet(key: string): string | null {
  try {
    const store = globalThis.localStorage;
    return store ? store.getItem(key) : null;
  } catch {
    return null;
  }
}

export function safeLocalSet(key: string, value: string): boolean {
  try {
    const store = globalThis.localStorage;
    if (!store) return false;
    store.setItem(key, value);
    return true;
  } catch {
    return false;
  }
}

export function safeLocalRemove(key: string): boolean {
  try {
    const store = globalThis.localStorage;
    if (!store) return false;
    store.removeItem(key);
    return true;
  } catch {
    return false;
  }
}

export function safeSessionGet(key: string): string | null {
  try {
    const store = globalThis.sessionStorage;
    return store ? store.getItem(key) : null;
  } catch {
    return null;
  }
}

export function safeSessionSet(key: string, value: string): boolean {
  try {
    const store = globalThis.sessionStorage;
    if (!store) return false;
    store.setItem(key, value);
    return true;
  } catch {
    return false;
  }
}

export function safeSessionRemove(key: string): boolean {
  try {
    const store = globalThis.sessionStorage;
    if (!store) return false;
    store.removeItem(key);
    return true;
  } catch {
    return false;
  }
}

/** Normalize a bilingual route path so `/ch02-lens-optics/` and `/en/ch02-lens-optics/` share one key. */
export function normalizeMirrorRoute(pathname: string): string {
  const clean = pathname.replace(/\/+$/, '') || '/';
  const withoutBase = clean.replace(/^\/photon-to-pixel(?=\/|$)/, '') || '/';
  const withoutEn = withoutBase === '/en'
    ? '/'
    : withoutBase.replace(/^\/en(?=\/)/, '') || '/';
  return withoutEn.endsWith('/') ? withoutEn : `${withoutEn}/`;
}
