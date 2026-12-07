import type { NormalizedFaultRule } from "../engine/validate-rules.js";
import type { StorageFaultEvent } from "../types.js";

export interface SerializableBootstrapConfig {
  readonly instanceId: string;
  readonly faults: readonly NormalizedFaultRule[];
  readonly enabled: boolean;
  readonly maxEvents: number;
  readonly includeKeys: boolean;
}

export interface RecordedDocEvent {
  readonly docId: string;
  readonly seq: number;
  readonly event: StorageFaultEvent;
}

/**
 * Self-contained, browser-serializable initialization script passed to
 * Playwright's `page.addInitScript()`.
 *
 * IMPORTANT: This function is serialized with `.toString()` and evaluated inside
 * the browser before application scripts run. It must NEVER reference any
 * module-level variables, helper functions, or Node.js modules outside its body.
 */
export function bootstrapStorageFaultsInPage(
  config: SerializableBootstrapConfig
): void {
  const STATE_SYMBOL = Symbol.for(
    "browser-storage-fault-lab.playwrightState"
  );
  const REGISTRY_SYMBOL = Symbol.for(
    "browser-storage-fault-lab.activeInstallations"
  );
  const BRIDGE_NAME = "__browserStorageFaultLabReportEvent";

  interface PageController {
    readonly instanceId: string;
    readonly docId: string;
    disable(): void;
    uninstall(): void;
    getEvents(): RecordedDocEvent[];
    clearEvents(): void;
  }

  interface SharedPageState {
    readonly controllers: Record<string, PageController | undefined>;
    readonly disabledIds: Record<string, boolean | undefined>;
  }

  const globalObj = globalThis as unknown as Record<string | symbol, unknown>;

  let pageState = globalObj[STATE_SYMBOL] as SharedPageState | undefined;
  if (
    pageState === null ||
    typeof pageState !== "object" ||
    typeof pageState.controllers !== "object"
  ) {
    pageState = {
      controllers: Object.create(null) as Record<
        string,
        PageController | undefined
      >,
      disabledIds: Object.create(null) as Record<string, boolean | undefined>
    };
    try {
      Object.defineProperty(globalThis, STATE_SYMBOL, {
        value: pageState,
        configurable: true,
        enumerable: false,
        writable: true
      });
    } catch {
      // Proceed even if globalThis cannot define symbol property.
    }
  }

  if (pageState.controllers[config.instanceId] !== undefined) {
    return;
  }

  if (typeof Storage === "undefined" || Storage.prototype === undefined) {
    return;
  }

  const storageProto = Storage.prototype as unknown as Record<string, unknown>;

  let registry = globalObj[REGISTRY_SYMBOL] as
    | WeakMap<object, { owner: object }>
    | undefined;
  if (
    registry === null ||
    typeof registry !== "object" ||
    typeof registry.get !== "function"
  ) {
    registry = new WeakMap<object, { owner: object }>();
    try {
      Object.defineProperty(globalThis, REGISTRY_SYMBOL, {
        value: registry,
        configurable: true,
        enumerable: false,
        writable: true
      });
    } catch {
      // Keep local WeakMap reference if globalThis is frozen.
    }
  }

  if (registry.has(storageProto)) {
    throw new Error(
      "Another Browser Storage Fault Lab installation is already active on Storage.prototype."
    );
  }

  const tryReadStorage = (
    kind: "localStorage" | "sessionStorage"
  ): Storage | undefined => {
    try {
      const candidate = window[kind];
      if (
        candidate !== null &&
        typeof candidate === "object" &&
        typeof candidate.getItem === "function" &&
        typeof candidate.setItem === "function" &&
        typeof candidate.removeItem === "function" &&
        typeof candidate.clear === "function"
      ) {
        return candidate;
      }
      return undefined;
    } catch {
      return undefined;
    }
  };

  const localStorageRef = tryReadStorage("localStorage");
  const sessionStorageRef = tryReadStorage("sessionStorage");

  const docId =
    Math.random().toString(36).slice(2) + "-" + Date.now().toString(36);
  const counters = new Array<number>(config.faults.length).fill(0);
  const recordedEvents: RecordedDocEvent[] = [];
  let seq = 0;
  let enabled =
    config.enabled && pageState.disabledIds[config.instanceId] !== true;
  let installed = true;

  const DEFAULT_MESSAGES: Record<string, string> = {
    QuotaExceededError: "Storage quota has been exceeded.",
    SecurityError: "Access to storage was denied due to a security policy.",
    InvalidStateError: "Storage is in an invalid state for this operation.",
    UnknownError: "An unknown storage error occurred."
  };

  const resolveError = (
    errorSpec: NormalizedFaultRule["error"]
  ): { name: string; message: string } => {
    if (typeof errorSpec === "string") {
      return {
        name: errorSpec,
        message:
          DEFAULT_MESSAGES[errorSpec] ?? "An unknown storage error occurred."
      };
    }
    return {
      name: errorSpec.name,
      message: errorSpec.message
    };
  };

  const createBrowserError = (
    name: string,
    message: string
  ): Error => {
    if (typeof DOMException === "function") {
      try {
        const domErr = new DOMException(message, name);
        if (domErr.name === name && domErr.message === message) {
          return domErr;
        }
      } catch {
        // Fallback to Error below.
      }
    }
    const err = new Error(message);
    err.name = name;
    return err;
  };

  const shouldTriggerRule = (
    trigger: NormalizedFaultRule["trigger"],
    occurrence: number
  ): boolean => {
    if (occurrence < 1) {
      return false;
    }
    if (trigger.type === "always") {
      return true;
    }
    if (trigger.type === "once") {
      return occurrence === 1;
    }
    if (trigger.type === "nth") {
      return occurrence === trigger.call;
    }
    return occurrence % trigger.interval === 0;
  };

  const evaluateFault = (
    storage: "localStorage" | "sessionStorage",
    operation: "getItem" | "setItem" | "removeItem" | "clear",
    key: string | undefined
  ): void => {
    if (!enabled) {
      return;
    }

    for (let i = 0; i < config.faults.length; i += 1) {
      const rule = config.faults[i];
      if (
        rule === undefined ||
        rule.storage !== storage ||
        rule.operation !== operation
      ) {
        continue;
      }
      if (
        rule.operation !== "clear" &&
        rule.key !== undefined &&
        rule.key !== key
      ) {
        continue;
      }

      const occurrence = (counters[i] ?? 0) + 1;
      counters[i] = occurrence;

      if (!shouldTriggerRule(rule.trigger, occurrence)) {
        continue;
      }

      const resolved = resolveError(rule.error);
      const thrownError = createBrowserError(resolved.name, resolved.message);
      seq += 1;

      const event: StorageFaultEvent =
        config.includeKeys && operation !== "clear" && key !== undefined
          ? {
              ruleId: rule.id,
              storage,
              operation,
              key,
              errorName: resolved.name,
              message: resolved.message,
              occurrence,
              timestamp: Date.now()
            }
          : {
              ruleId: rule.id,
              storage,
              operation,
              errorName: resolved.name,
              message: resolved.message,
              occurrence,
              timestamp: Date.now()
            };

      const entry: RecordedDocEvent = { docId, seq, event };
      if (config.maxEvents > 0) {
        while (recordedEvents.length >= config.maxEvents) {
          recordedEvents.shift();
        }
        recordedEvents.push(entry);
      }

      const bridge = globalObj[BRIDGE_NAME];
      if (typeof bridge === "function") {
        try {
          (
            bridge as (
              instanceId: string,
              doc: string,
              eventSeq: number,
              ev: StorageFaultEvent
            ) => void
          )(config.instanceId, docId, seq, { ...event });
        } catch {
          // Isolate bridge reporting errors from storage behavior.
        }
      }

      throw thrownError;
    }
  };

  const resolveReceiverKind = (
    receiver: unknown
  ): "localStorage" | "sessionStorage" | undefined => {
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
  };

  const operations: Array<"getItem" | "setItem" | "removeItem" | "clear"> = [
    "getItem",
    "setItem",
    "removeItem",
    "clear"
  ];

  const originalDescriptors: Array<{
    operation: "getItem" | "setItem" | "removeItem" | "clear";
    descriptor: PropertyDescriptor | undefined;
  }> = [];

  const restoreAll = (): void => {
    for (let i = originalDescriptors.length - 1; i >= 0; i -= 1) {
      const record = originalDescriptors[i];
      if (record === undefined) {
        continue;
      }
      if (record.descriptor !== undefined) {
        Object.defineProperty(storageProto, record.operation, record.descriptor);
      } else {
        delete storageProto[record.operation];
      }
    }
  };

  try {
    for (let i = 0; i < operations.length; i += 1) {
      const operation = operations[i]!;
      const ownDescriptor = Object.getOwnPropertyDescriptor(
        storageProto,
        operation
      );

      let fallbackFn: ((...args: unknown[]) => unknown) | undefined;
      if (ownDescriptor !== undefined) {
        if (!ownDescriptor.configurable) {
          throw new TypeError(
            `Cannot intercept Storage.prototype.${operation}: property is not configurable.`
          );
        }
        if (typeof ownDescriptor.value === "function") {
          fallbackFn = ownDescriptor.value as (...args: unknown[]) => unknown;
        }
      } else if (typeof storageProto[operation] === "function") {
        fallbackFn = storageProto[operation] as (
          ...args: unknown[]
        ) => unknown;
      }

      if (
        fallbackFn === undefined &&
        (ownDescriptor === undefined || typeof ownDescriptor.get !== "function")
      ) {
        throw new TypeError(
          `Cannot intercept Storage.prototype.${operation}: method is missing.`
        );
      }

      const invokeOriginal = (receiver: unknown, args: unknown[]): unknown => {
        if (ownDescriptor !== undefined && typeof ownDescriptor.get === "function") {
          const fn = Reflect.apply(ownDescriptor.get, receiver, []);
          return Reflect.apply(
            fn as (...fnArgs: unknown[]) => unknown,
            receiver,
            args
          );
        }
        return Reflect.apply(fallbackFn!, receiver, args);
      };

      const wrapped = function storageFaultLabPlaywrightInterceptor(
        this: unknown,
        ...args: unknown[]
      ): unknown {
        const kind = resolveReceiverKind(this);
        if (kind === undefined) {
          return invokeOriginal(this, args);
        }

        const hasArgs =
          operation === "clear"
            ? true
            : operation === "setItem"
              ? args.length >= 2
              : args.length >= 1;

        if (!hasArgs) {
          return invokeOriginal(this, args);
        }

        if (operation === "clear") {
          evaluateFault(kind, "clear", undefined);
        } else {
          evaluateFault(kind, operation, String(args[0]));
        }

        return invokeOriginal(this, args);
      };

      Object.defineProperty(storageProto, operation, {
        value: wrapped,
        writable: true,
        enumerable: ownDescriptor?.enumerable ?? true,
        configurable: true
      });

      originalDescriptors.push({
        operation,
        descriptor: ownDescriptor
      });
    }
  } catch (err) {
    restoreAll();
    throw err;
  }

  const ownerToken = { instanceId: config.instanceId };
  registry.set(storageProto, { owner: ownerToken });

  pageState.controllers[config.instanceId] = {
    instanceId: config.instanceId,
    docId,
    disable(): void {
      enabled = false;
      pageState!.disabledIds[config.instanceId] = true;
    },
    uninstall(): void {
      if (!installed) {
        return;
      }
      installed = false;
      restoreAll();
      const active = registry?.get(storageProto);
      if (active !== undefined && active.owner === ownerToken) {
        registry?.delete(storageProto);
      }
      delete pageState!.controllers[config.instanceId];
    },
    getEvents(): RecordedDocEvent[] {
      return recordedEvents.map((entry) => ({
        docId: entry.docId,
        seq: entry.seq,
        event: { ...entry.event }
      }));
    },
    clearEvents(): void {
      recordedEvents.length = 0;
    }
  };
}

/**
 * Self-contained helper passed to `page.evaluate()` and `page.addInitScript()`
 * to disable a specific handle instance cleanly across navigations.
 */
export function disableInstanceInPage(instanceId: string): void {
  const STATE_SYMBOL = Symbol.for(
    "browser-storage-fault-lab.playwrightState"
  );
  const globalObj = globalThis as unknown as Record<symbol, unknown>;
  const state = globalObj[STATE_SYMBOL] as
    | {
        controllers?: Record<string, { disable(): void } | undefined>;
        disabledIds?: Record<string, boolean | undefined>;
      }
    | undefined;

  if (state === undefined || state === null) {
    return;
  }

  if (state.disabledIds !== undefined) {
    state.disabledIds[instanceId] = true;
  }
  const controller = state.controllers?.[instanceId];
  if (controller !== undefined) {
    controller.disable();
  }
}

/**
 * Self-contained helper passed to `page.evaluate()` to read synchronous
 * events recorded inside the current document.
 */
export function readEventsInPage(instanceId: string): RecordedDocEvent[] {
  const STATE_SYMBOL = Symbol.for(
    "browser-storage-fault-lab.playwrightState"
  );
  const globalObj = globalThis as unknown as Record<symbol, unknown>;
  const state = globalObj[STATE_SYMBOL] as
    | {
        controllers?: Record<
          string,
          { getEvents(): RecordedDocEvent[] } | undefined
        >;
      }
    | undefined;

  const controller = state?.controllers?.[instanceId];
  if (controller === undefined) {
    return [];
  }
  return controller.getEvents();
}

/**
 * Self-contained helper passed to `page.evaluate()` to clear events recorded
 * inside the current document.
 */
export function clearEventsInPage(instanceId: string): void {
  const STATE_SYMBOL = Symbol.for(
    "browser-storage-fault-lab.playwrightState"
  );
  const globalObj = globalThis as unknown as Record<symbol, unknown>;
  const state = globalObj[STATE_SYMBOL] as
    | {
        controllers?: Record<string, { clearEvents(): void } | undefined>;
      }
    | undefined;

  const controller = state?.controllers?.[instanceId];
  if (controller !== undefined) {
    controller.clearEvents();
  }
}

/**
 * Self-contained helper passed to `page.evaluate()` to uninstall native
 * prototype patches in the current document only.
 */
export function restoreCurrentDocumentInPage(instanceId: string): void {
  const STATE_SYMBOL = Symbol.for(
    "browser-storage-fault-lab.playwrightState"
  );
  const globalObj = globalThis as unknown as Record<symbol, unknown>;
  const state = globalObj[STATE_SYMBOL] as
    | {
        controllers?: Record<string, { uninstall(): void } | undefined>;
      }
    | undefined;

  const controller = state?.controllers?.[instanceId];
  if (controller !== undefined) {
    controller.uninstall();
  }
}
