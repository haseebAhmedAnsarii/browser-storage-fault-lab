import type { StorageOperation } from "../types.js";

export type StoragePrototypeMethod = (...args: unknown[]) => unknown;

export interface ActiveInstallation {
  readonly owner: object;
  readonly target: Window;
  readonly storageProto: object;
  readonly originalDescriptors: ReadonlyMap<
    StorageOperation,
    PropertyDescriptor | undefined
  >;
  readonly originalMethods: ReadonlyMap<
    StorageOperation,
    StoragePrototypeMethod
  >;
}

const REGISTRY_SYMBOL = Symbol.for(
  "browser-storage-fault-lab.activeInstallations"
);

const fallbackRegistry = new WeakMap<object, ActiveInstallation>();

function isWeakMapLike(
  value: unknown
): value is WeakMap<object, ActiveInstallation> {
  if (value === null || typeof value !== "object") {
    return false;
  }
  const candidate = value as Record<string, unknown>;
  return (
    typeof candidate.get === "function" &&
    typeof candidate.set === "function" &&
    typeof candidate.delete === "function"
  );
}

/**
 * Lazily returns the shared installation registry keyed by `Storage.prototype`.
 * Never mutates `globalThis` during module import.
 */
export function getInstallationRegistry(): WeakMap<object, ActiveInstallation> {
  const globalRecord = globalThis as Record<symbol, unknown>;
  const existing = globalRecord[REGISTRY_SYMBOL];
  if (isWeakMapLike(existing)) {
    return existing;
  }

  const created = new WeakMap<object, ActiveInstallation>();
  try {
    Object.defineProperty(globalThis, REGISTRY_SYMBOL, {
      value: created,
      configurable: true,
      enumerable: false,
      writable: true
    });
    return created;
  } catch {
    return fallbackRegistry;
  }
}

export function getActiveInstallation(
  storageProto: object | null | undefined
): ActiveInstallation | undefined {
  if (storageProto === null || typeof storageProto !== "object") {
    return undefined;
  }
  return getInstallationRegistry().get(storageProto);
}
