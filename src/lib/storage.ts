/** Browser storage that never throws: it can be blocked (private mode), full, or hold broken JSON. */
export function readText(key: string, storage: () => Storage = () => localStorage): string | null {
  try { return storage().getItem(key); } catch { return null; }
}

/** `null` removes the entry. */
export function writeText(key: string, value: string | null, storage: () => Storage = () => localStorage) {
  try {
    if (value === null) storage().removeItem(key);
    else storage().setItem(key, value);
  } catch { /* the value just won't survive a refresh */ }
}

/** The stored JSON, not checked in any way; null when there is none. */
export function readJson(key: string): any {
  try { return JSON.parse(readText(key) ?? 'null'); } catch { return null; }
}

export const writeJson = (key: string, value: unknown) => writeText(key, value === null ? null : JSON.stringify(value));
