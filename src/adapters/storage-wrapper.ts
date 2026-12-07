import type { FaultEngine } from "../engine/fault-engine.js";
import { assertValidStorageKind } from "../engine/validate-rules.js";
import { getActiveInstallation } from "../internal/registry.js";
import type { StorageKind, StorageOperation } from "../types.js";

function assertValidStorageInstance(storage: unknown): asserts storage is Storage {
  if (storage === null || typeof storage !== "object") {
    throw new TypeError(
      "Invalid storage instance: expected a Storage-compatible object."
    );
  }

  const candidate = storage as Record<string, unknown>;
  const requiredMethods = ["getItem", "setItem", "removeItem", "clear", "key"];
  for (const method of requiredMethods) {
    if (typeof candidate[method] !== "function") {
      throw new TypeError(
        `Invalid storage instance: missing required method "${method}".`
      );
    }
  }
}

function invokeOriginalMethod(
  storage: Storage,
  operation: StorageOperation,
  owner: object,
  args: readonly unknown[]
): unknown {
  const proto = Object.getPrototypeOf(storage) as object | null;
  const active = getActiveInstallation(proto);
  if (active !== undefined && active.owner === owner) {
    const originalMethod = active.originalMethods.get(operation);
    if (originalMethod !== undefined) {
      return Reflect.apply(originalMethod, storage, args);
    }
  }

  const method = storage[operation] as (...methodArgs: unknown[]) => unknown;
  return Reflect.apply(method, storage, args);
}

/**
 * Creates a `Storage`-compatible wrapper that checks fault rules before
 * delegating successful calls to the wrapped `Storage` instance.
 */
export function createStorageWrapper(
  storage: Storage,
  kind: StorageKind,
  engine: FaultEngine,
  owner: object
): Storage {
  assertValidStorageInstance(storage);
  assertValidStorageKind(kind, "storage kind");

  const wrapper: Storage = {
    get length(): number {
      return storage.length;
    },

    key(index: number): string | null {
      return storage.key(index);
    },

    getItem(...args: [key: string]): string | null {
      if (args.length < 1) {
        return invokeOriginalMethod(storage, "getItem", owner, args) as
          | string
          | null;
      }

      const normalizedKey = String(args[0]);
      engine.beforeOperation({
        storage: kind,
        operation: "getItem",
        key: normalizedKey
      });

      return invokeOriginalMethod(storage, "getItem", owner, args) as
        | string
        | null;
    },

    setItem(...args: [key: string, value: string]): void {
      if (args.length < 2) {
        invokeOriginalMethod(storage, "setItem", owner, args);
        return;
      }

      const normalizedKey = String(args[0]);
      engine.beforeOperation({
        storage: kind,
        operation: "setItem",
        key: normalizedKey
      });

      invokeOriginalMethod(storage, "setItem", owner, args);
    },

    removeItem(...args: [key: string]): void {
      if (args.length < 1) {
        invokeOriginalMethod(storage, "removeItem", owner, args);
        return;
      }

      const normalizedKey = String(args[0]);
      engine.beforeOperation({
        storage: kind,
        operation: "removeItem",
        key: normalizedKey
      });

      invokeOriginalMethod(storage, "removeItem", owner, args);
    },

    clear(): void {
      engine.beforeOperation({
        storage: kind,
        operation: "clear"
      });

      invokeOriginalMethod(storage, "clear", owner, []);
    }
  };

  return wrapper;
}
