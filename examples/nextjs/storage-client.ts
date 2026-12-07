/**
 * Example Next.js App Router client helper demonstrating SSR-safe usage.
 *
 * `browser-storage-fault-lab` can also be imported in SSR environments without
 * touching `window` or `Storage` globals during module evaluation.
 */
export function readClientPreference(key: string, fallback: string): string {
  if (typeof window === "undefined") {
    return fallback;
  }

  try {
    return window.localStorage.getItem(key) ?? fallback;
  } catch {
    return fallback;
  }
}

export function writeClientPreference(key: string, value: string): boolean {
  if (typeof window === "undefined") {
    return false;
  }

  try {
    window.localStorage.setItem(key, value);
    return true;
  } catch {
    return false;
  }
}
