/**
 * Supported Web Storage backends targeted by fault injection rules.
 */
export type StorageKind = "localStorage" | "sessionStorage";

/**
 * Web Storage operations intercepted by Browser Storage Fault Lab.
 */
export type StorageOperation = "getItem" | "setItem" | "removeItem" | "clear";

/**
 * Built-in browser-compatible storage error names.
 */
export type StorageErrorName =
  | "QuotaExceededError"
  | "SecurityError"
  | "InvalidStateError"
  | "UnknownError";

/**
 * Custom error definition thrown when a matching fault rule triggers.
 */
export interface CustomStorageError {
  name: string;
  message: string;
}

/**
 * Controls when a matching fault rule triggers relative to its match count.
 */
export type FaultTrigger =
  | { type: "always" }
  | { type: "once" }
  | {
      type: "nth";
      call: number;
    }
  | {
      type: "every";
      interval: number;
    };

/**
 * Shared fields for all storage fault rules.
 */
export interface StorageFaultRuleBase {
  id?: string;
  storage: StorageKind;
  error: StorageErrorName | CustomStorageError;
  trigger?: FaultTrigger;
}

/**
 * Rule describing when and how to fail a specific Web Storage operation.
 */
export type StorageFaultRule =
  | (StorageFaultRuleBase & {
      operation: "getItem" | "setItem" | "removeItem";
      key?: string;
    })
  | (StorageFaultRuleBase & {
      operation: "clear";
      key?: never;
    });

/**
 * Diagnostic metadata emitted when a fault rule triggers.
 *
 * Storage values are never recorded. Storage keys are omitted unless
 * `includeKeys: true` is enabled in the lab options.
 */
export interface StorageFaultEvent {
  ruleId: string;
  storage: StorageKind;
  operation: StorageOperation;
  key?: string;
  errorName: string;
  message: string;
  occurrence: number;
  timestamp: number;
}

/**
 * Configuration options for creating a {@link StorageFaultLab} instance.
 */
export interface StorageFaultLabOptions {
  faults?: readonly StorageFaultRule[];
  enabled?: boolean;
  maxEvents?: number;
  includeKeys?: boolean;
  onFault?: (event: StorageFaultEvent) => void;
}

/**
 * Controller for injecting controlled storage faults via wrapping or native interception.
 */
export interface StorageFaultLab {
  wrap(storage: Storage, kind: StorageKind): Storage;

  install(target?: Window): void;
  uninstall(): void;
  enable(): void;
  disable(): void;
  reset(): void;
  clearEvents(): void;

  getEvents(): readonly StorageFaultEvent[];

  subscribe(listener: (event: StorageFaultEvent) => void): () => void;

  dispose(): void;
}
