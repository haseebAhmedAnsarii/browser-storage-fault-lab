import type { FaultEngine } from "../engine/fault-engine.js";
import {
  getGlobalWindow,
  resolveStorageKindFromReceiver,
  resolveStoragePrototype,
  tryReadStorageReference
} from "../internal/environment.js";
import {
  getInstallationRegistry,
  type ActiveInstallation,
  type StoragePrototypeMethod
} from "../internal/registry.js";
import type { StorageOperation } from "../types.js";

const INTERCEPTED_OPERATIONS: readonly StorageOperation[] = [
  "getItem",
  "setItem",
  "removeItem",
  "clear"
];

interface PatchedMethodRecord {
  readonly operation: StorageOperation;
  readonly originalDescriptor: PropertyDescriptor | undefined;
}

function invokeOriginalDescriptor(
  descriptor: PropertyDescriptor | undefined,
  fallbackMethod: StoragePrototypeMethod,
  receiver: unknown,
  args: readonly unknown[]
): unknown {
  if (descriptor !== undefined && typeof descriptor.get === "function") {
    const resolved = Reflect.apply(descriptor.get, receiver, []);
    if (typeof resolved !== "function") {
      throw new TypeError("Resolved Storage property getter did not return a function.");
    }
    return Reflect.apply(
      resolved as StoragePrototypeMethod,
      receiver,
      args
    );
  }

  return Reflect.apply(fallbackMethod, receiver, args);
}

function restoreDescriptor(
  storageProto: object,
  operation: StorageOperation,
  descriptor: PropertyDescriptor | undefined
): void {
  if (descriptor !== undefined) {
    Object.defineProperty(storageProto, operation, descriptor);
  } else {
    delete (storageProto as Record<string, unknown>)[operation];
  }
}

function hasMinimumArguments(
  operation: StorageOperation,
  argCount: number
): boolean {
  switch (operation) {
    case "getItem":
    case "removeItem":
      return argCount >= 1;
    case "setItem":
      return argCount >= 2;
    case "clear":
      return true;
  }
}

/**
 * Patches `Storage.prototype` methods (`getItem`, `setItem`, `removeItem`, `clear`)
 * for a target `Window` while preserving native behavior for unrelated receivers,
 * saving original descriptors, and rolling back cleanly on partial failure.
 */
export class NativeStorageInterceptor {
  private readonly engine: FaultEngine;
  private readonly owner: object;
  private activeInstallation: ActiveInstallation | null = null;

  constructor(engine: FaultEngine, owner: object) {
    this.engine = engine;
    this.owner = owner;
  }

  install(target?: Window): void {
    if (this.activeInstallation !== null) {
      throw new Error(
        "StorageFaultLab is already installed. Call uninstall() before installing again."
      );
    }

    const resolvedTarget = target ?? getGlobalWindow();
    if (resolvedTarget === undefined) {
      throw new Error(
        "Cannot install native storage faults: no Window object is available in this environment."
      );
    }

    const storageProto = resolveStoragePrototype(resolvedTarget);
    if (storageProto === undefined) {
      throw new Error(
        "Cannot install native storage faults: target Window does not expose a valid Storage.prototype."
      );
    }

    const registry = getInstallationRegistry();
    if (registry.has(storageProto)) {
      throw new Error(
        "Another StorageFaultLab instance is already installed on this Storage.prototype. Uninstall the active instance first."
      );
    }

    const localStorageRef = tryReadStorageReference(
      resolvedTarget,
      "localStorage"
    );
    const sessionStorageRef = tryReadStorageReference(
      resolvedTarget,
      "sessionStorage"
    );

    if (
      localStorageRef !== undefined &&
      localStorageRef === sessionStorageRef
    ) {
      throw new Error(
        "Cannot install native storage faults: localStorage and sessionStorage refer to the same object instance."
      );
    }

    const patched: PatchedMethodRecord[] = [];
    const originalDescriptors = new Map<
      StorageOperation,
      PropertyDescriptor | undefined
    >();
    const originalMethods = new Map<StorageOperation, StoragePrototypeMethod>();

    try {
      for (const operation of INTERCEPTED_OPERATIONS) {
        const ownDescriptor = Object.getOwnPropertyDescriptor(
          storageProto,
          operation
        );

        let fallbackMethod: StoragePrototypeMethod;
        if (ownDescriptor !== undefined) {
          if (!ownDescriptor.configurable) {
            throw new TypeError(
              `Cannot intercept Storage.prototype.${operation}: property is not configurable.`
            );
          }

          if (typeof ownDescriptor.value === "function") {
            fallbackMethod = ownDescriptor.value as StoragePrototypeMethod;
          } else if (typeof ownDescriptor.get === "function") {
            const getter = ownDescriptor.get;
            fallbackMethod = function resolvedGetterCall(
              this: unknown,
              ...callArgs: unknown[]
            ): unknown {
              const fn = Reflect.apply(getter, this, []);
              if (typeof fn !== "function") {
                throw new TypeError(
                  `Storage.prototype.${operation} getter did not return a function.`
                );
              }
              return Reflect.apply(fn as StoragePrototypeMethod, this, callArgs);
            };
          } else {
            throw new TypeError(
              `Cannot intercept Storage.prototype.${operation}: descriptor is not callable.`
            );
          }
        } else {
          const inherited = (storageProto as Record<string, unknown>)[
            operation
          ];
          if (typeof inherited !== "function") {
            throw new TypeError(
              `Cannot intercept Storage.prototype.${operation}: method is missing on Storage.prototype.`
            );
          }
          fallbackMethod = inherited as StoragePrototypeMethod;
        }

        originalDescriptors.set(operation, ownDescriptor);
        originalMethods.set(operation, fallbackMethod);

        const engine = this.engine;
        const wrappedMethod = function storageFaultLabInterceptor(
          this: unknown,
          ...args: unknown[]
        ): unknown {
          const storageKind = resolveStorageKindFromReceiver(
            this,
            localStorageRef,
            sessionStorageRef
          );

          if (
            storageKind === undefined ||
            !hasMinimumArguments(operation, args.length)
          ) {
            return invokeOriginalDescriptor(
              ownDescriptor,
              fallbackMethod,
              this,
              args
            );
          }

          if (operation === "clear") {
            engine.beforeOperation({
              storage: storageKind,
              operation: "clear"
            });
          } else {
            const normalizedKey = String(args[0]);
            engine.beforeOperation({
              storage: storageKind,
              operation,
              key: normalizedKey
            });
          }

          return invokeOriginalDescriptor(
            ownDescriptor,
            fallbackMethod,
            this,
            args
          );
        };

        Object.defineProperty(storageProto, operation, {
          value: wrappedMethod,
          writable: true,
          enumerable: ownDescriptor?.enumerable ?? true,
          configurable: true
        });

        patched.push({
          operation,
          originalDescriptor: ownDescriptor
        });
      }

      const installation: ActiveInstallation = {
        owner: this.owner,
        target: resolvedTarget,
        storageProto,
        originalDescriptors,
        originalMethods
      };

      registry.set(storageProto, installation);
      this.activeInstallation = installation;
    } catch (error) {
      for (let i = patched.length - 1; i >= 0; i -= 1) {
        const record = patched[i];
        if (record !== undefined) {
          try {
            restoreDescriptor(
              storageProto,
              record.operation,
              record.originalDescriptor
            );
          } catch {
            // Best-effort rollback for previously patched descriptors.
          }
        }
      }
      throw error;
    }
  }

  uninstall(): void {
    const installation = this.activeInstallation;
    if (installation === null) {
      return;
    }

    const { storageProto, originalDescriptors } = installation;
    for (let i = INTERCEPTED_OPERATIONS.length - 1; i >= 0; i -= 1) {
      const operation = INTERCEPTED_OPERATIONS[i];
      if (operation === undefined) {
        continue;
      }
      const descriptor = originalDescriptors.get(operation);
      restoreDescriptor(storageProto, operation, descriptor);
    }

    const registry = getInstallationRegistry();
    const current = registry.get(storageProto);
    if (current !== undefined && current.owner === this.owner) {
      registry.delete(storageProto);
    }

    this.activeInstallation = null;
  }
}
