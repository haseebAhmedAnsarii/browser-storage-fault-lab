import type { StorageKind } from "../types.js";

/**
 * Safely resolves the global `Window` instance without throwing in SSR/Node environments.
 */
export function getGlobalWindow(): Window | undefined {
  return typeof window !== "undefined" ? window : undefined;
}

function isStorageLike(value: unknown): value is Storage {
  if (value === null || typeof value !== "object") {
    return false;
  }

  const candidate = value as Record<string, unknown>;
  return (
    typeof candidate.getItem === "function" &&
    typeof candidate.setItem === "function" &&
    typeof candidate.removeItem === "function" &&
    typeof candidate.clear === "function"
  );
}

/**
 * Safely reads `target.localStorage` or `target.sessionStorage`, returning
 * `undefined` if property access throws (such as `SecurityError` on opaque
 * origins or restricted frames).
 */
export function tryReadStorageReference(
  target: Window,
  kind: StorageKind
): Storage | undefined {
  try {
    const storage = target[kind];
    return isStorageLike(storage) ? storage : undefined;
  } catch {
    return undefined;
  }
}

/**
 * Resolves `Storage.prototype` for a target `Window` realm.
 */
export function resolveStoragePrototype(target: Window): object | undefined {
  const windowWithStorage = target as unknown as {
    Storage?: { prototype?: unknown };
  };

  const targetProto = windowWithStorage.Storage?.prototype;
  if (targetProto !== null && typeof targetProto === "object") {
    return targetProto;
  }

  const globalWin = getGlobalWindow();
  if (
    globalWin !== undefined &&
    target === globalWin &&
    typeof Storage !== "undefined" &&
    Storage.prototype !== null &&
    typeof Storage.prototype === "object"
  ) {
    return Storage.prototype;
  }

  return undefined;
}

/**
 * Distinguishes `localStorage`, `sessionStorage`, and unrelated/invalid receivers
 * using strict object identity while guarding against `undefined === undefined`.
 */
export function resolveStorageKindFromReceiver(
  receiver: unknown,
  localStorageRef: Storage | undefined,
  sessionStorageRef: Storage | undefined
): StorageKind | undefined {
  if (receiver === null || typeof receiver !== "object") {
    return undefined;
  }

  if (localStorageRef !== undefined && receiver === localStorageRef) {
    return "localStorage";
  }

  if (sessionStorageRef !== undefined && receiver === sessionStorageRef) {
    return "sessionStorage";
  }

  return undefined;
}
