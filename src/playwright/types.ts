import type {
  StorageFaultEvent,
  StorageFaultLabOptions
} from "../types.js";

/**
 * Serializable options accepted by {@link installStorageFaults}.
 *
 * Non-serializable Node callbacks such as `onFault` are omitted because
 * browser initialization scripts execute inside the page context.
 */
export type PlaywrightFaultOptions = Omit<StorageFaultLabOptions, "onFault">;

/**
 * Handle for inspecting and controlling injected browser storage faults
 * from a Playwright test.
 */
export interface PlaywrightFaultHandle {
  /**
   * Returns recorded fault metadata across navigations for this handle,
   * capped by `maxEvents`. Storage values are never recorded.
   */
  getEvents(): Promise<readonly StorageFaultEvent[]>;

  /**
   * Clears recorded fault events both in the test handle and in the current document.
   */
  clearEvents(): Promise<void>;

  /**
   * Disables fault injection in the current document and for subsequent
   * navigations initiated on this page.
   */
  disable(): Promise<void>;

  /**
   * Restores the original `Storage.prototype` descriptors in the current
   * document only.
   *
   * Note: Due to Playwright's `page.addInitScript()` semantics, restoring the
   * current document does not unregister the initialization script for future
   * navigations. Use `disable()` to keep faults inactive across navigations, or
   * create a fresh `Page` per test for complete isolation.
   */
  restoreCurrentDocument(): Promise<void>;
}
