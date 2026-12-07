import { createStorageWrapper } from "./adapters/storage-wrapper.js";
import { NativeStorageInterceptor } from "./adapters/native-interceptor.js";
import { FaultEngine } from "./engine/fault-engine.js";
import { validateLabOptions } from "./engine/validate-rules.js";
import type {
  StorageFaultEvent,
  StorageFaultLab,
  StorageFaultLabOptions,
  StorageKind
} from "./types.js";

/**
 * Creates a framework-independent Browser Storage Fault Lab controller.
 *
 * Importing or instantiating the lab has zero side effects on global browser
 * APIs until `install()` or `wrap()` is explicitly called.
 */
export function createStorageFaultLab(
  options?: StorageFaultLabOptions
): StorageFaultLab {
  const normalized = validateLabOptions(options);
  const engine = new FaultEngine(normalized);
  const labToken = {};
  const interceptor = new NativeStorageInterceptor(engine, labToken);

  const lab: StorageFaultLab = {
    wrap(storage: Storage, kind: StorageKind): Storage {
      return createStorageWrapper(storage, kind, engine, labToken);
    },

    install(target?: Window): void {
      interceptor.install(target);
    },

    uninstall(): void {
      interceptor.uninstall();
    },

    enable(): void {
      engine.enable();
    },

    disable(): void {
      engine.disable();
    },

    reset(): void {
      engine.reset();
    },

    clearEvents(): void {
      engine.clearEvents();
    },

    getEvents(): readonly StorageFaultEvent[] {
      return engine.getEvents();
    },

    subscribe(listener: (event: StorageFaultEvent) => void): () => void {
      return engine.subscribe(listener);
    },

    dispose(): void {
      interceptor.uninstall();
      engine.dispose();
    }
  };

  return lab;
}
