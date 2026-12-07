import type { Page } from "@playwright/test";
import { validateLabOptions } from "../engine/validate-rules.js";
import type { StorageFaultEvent } from "../types.js";
import {
  bootstrapStorageFaultsInPage,
  clearEventsInPage,
  disableInstanceInPage,
  readEventsInPage,
  restoreCurrentDocumentInPage,
  type RecordedDocEvent,
  type SerializableBootstrapConfig
} from "./install-in-page.js";
import type {
  PlaywrightFaultHandle,
  PlaywrightFaultOptions
} from "./types.js";

const BRIDGE_NAME = "__browserStorageFaultLabReportEvent";

interface InstanceEventBuffer {
  readonly maxEvents: number;
  readonly events: StorageFaultEvent[];
  readonly seenKeys: Set<string>;
  readonly clearedKeys: Set<string>;
}

interface PageBridgeState {
  bridgePromise: Promise<void> | null;
  readonly instances: Map<string, InstanceEventBuffer>;
}

const pageBridges = new WeakMap<Page, PageBridgeState>();

let nextInstanceCounter = 0;

function generateInstanceId(): string {
  nextInstanceCounter += 1;
  return `bsfl-${Date.now().toString(36)}-${nextInstanceCounter}`;
}

function recordEntry(
  buffer: InstanceEventBuffer,
  docId: string,
  seq: number,
  event: StorageFaultEvent
): void {
  const dedupKey = `${docId}:${seq}`;
  if (buffer.clearedKeys.has(dedupKey) || buffer.seenKeys.has(dedupKey)) {
    return;
  }
  buffer.seenKeys.add(dedupKey);

  if (buffer.maxEvents === 0) {
    return;
  }

  while (buffer.events.length >= buffer.maxEvents) {
    buffer.events.shift();
  }
  buffer.events.push({ ...event });
}

async function ensurePageBridge(
  page: Page,
  instanceId: string,
  maxEvents: number
): Promise<InstanceEventBuffer> {
  let state = pageBridges.get(page);
  if (state === undefined) {
    state = {
      bridgePromise: null,
      instances: new Map()
    };
    pageBridges.set(page, state);
  }

  const buffer: InstanceEventBuffer = {
    maxEvents,
    events: [],
    seenKeys: new Set(),
    clearedKeys: new Set()
  };
  state.instances.set(instanceId, buffer);

  if (
    state.bridgePromise === null &&
    typeof (page as unknown as { exposeFunction?: unknown }).exposeFunction ===
      "function"
  ) {
    const currentState = state;
    state.bridgePromise = page
      .exposeFunction(
        BRIDGE_NAME,
        (
          targetInstanceId: string,
          docId: string,
          seq: number,
          event: StorageFaultEvent
        ) => {
          const targetBuffer = currentState.instances.get(targetInstanceId);
          if (targetBuffer !== undefined) {
            recordEntry(targetBuffer, docId, seq, event);
          }
        }
      )
      .then(() => undefined)
      .catch(() => {
        // Fallback cleanly to page.evaluate-only retrieval if binding exists or fails.
      });
  }

  if (state.bridgePromise !== null) {
    await state.bridgePromise;
  }

  return buffer;
}

function assertValidPlaywrightPage(page: unknown): asserts page is Page {
  if (page === null || typeof page !== "object") {
    throw new TypeError("Expected a valid Playwright Page instance.");
  }
  const candidate = page as Record<string, unknown>;
  if (
    typeof candidate.addInitScript !== "function" ||
    typeof candidate.evaluate !== "function"
  ) {
    throw new TypeError(
      "Invalid Playwright Page: missing required addInitScript() or evaluate() method."
    );
  }
}

function validatePlaywrightOptions(
  options?: PlaywrightFaultOptions
): ReturnType<typeof validateLabOptions> {
  if (
    options !== undefined &&
    typeof options === "object" &&
    options !== null &&
    !Array.isArray(options) &&
    "onFault" in options &&
    (options as Record<string, unknown>).onFault !== undefined
  ) {
    throw new TypeError(
      'Playwright fault options do not support non-serializable "onFault" callbacks. Use handle.getEvents() instead.'
    );
  }

  return validateLabOptions(options);
}

/**
 * Installs controlled browser storage fault rules on a Playwright `Page` via
 * `page.addInitScript()` so faults are active before application scripts execute.
 */
export async function installStorageFaults(
  page: Page,
  options?: PlaywrightFaultOptions
): Promise<PlaywrightFaultHandle> {
  assertValidPlaywrightPage(page);
  const normalized = validatePlaywrightOptions(options);
  const instanceId = generateInstanceId();

  const config: SerializableBootstrapConfig = {
    instanceId,
    faults: normalized.faults,
    enabled: normalized.enabled,
    maxEvents: normalized.maxEvents,
    includeKeys: normalized.includeKeys
  };

  const buffer = await ensurePageBridge(page, instanceId, normalized.maxEvents);
  await page.addInitScript(bootstrapStorageFaultsInPage, config);

  // Also apply to the currently active document if a page is already open.
  try {
    await page.evaluate(bootstrapStorageFaultsInPage, config);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    if (message.includes("Another Browser Storage Fault Lab")) {
      throw error;
    }
    // Ignore if no execution context is ready yet (e.g. during navigation).
  }

  let disabled = !normalized.enabled;

  const syncCurrentDocumentEvents = async (): Promise<void> => {
    try {
      const docEvents: RecordedDocEvent[] = await page.evaluate(
        readEventsInPage,
        instanceId
      );
      for (const entry of docEvents) {
        recordEntry(buffer, entry.docId, entry.seq, entry.event);
      }
    } catch {
      // Page may be closed or mid-navigation; return buffered events captured so far.
    }
  };

  return {
    async getEvents(): Promise<readonly StorageFaultEvent[]> {
      await syncCurrentDocumentEvents();
      return buffer.events.map((event) => ({ ...event }));
    },

    async clearEvents(): Promise<void> {
      try {
        const docEvents: RecordedDocEvent[] = await page.evaluate(
          readEventsInPage,
          instanceId
        );
        for (const entry of docEvents) {
          buffer.clearedKeys.add(`${entry.docId}:${entry.seq}`);
        }
        await page.evaluate(clearEventsInPage, instanceId);
      } catch {
        // Ignore if page has no active execution context.
      }
      for (const seenKey of buffer.seenKeys) {
        buffer.clearedKeys.add(seenKey);
      }
      buffer.events.length = 0;
    },

    async disable(): Promise<void> {
      if (!disabled) {
        disabled = true;
        await page.addInitScript(disableInstanceInPage, instanceId);
      }
      try {
        await page.evaluate(disableInstanceInPage, instanceId);
      } catch {
        // Ignore if page has no active execution context.
      }
    },

    async restoreCurrentDocument(): Promise<void> {
      await syncCurrentDocumentEvents();
      await page.evaluate(restoreCurrentDocumentInPage, instanceId);
    }
  };
}

export type {
  PlaywrightFaultHandle,
  PlaywrightFaultOptions
} from "./types.js";

export type {
  CustomStorageError,
  FaultTrigger,
  StorageErrorName,
  StorageFaultEvent,
  StorageFaultRule,
  StorageFaultRuleBase,
  StorageKind,
  StorageOperation
} from "../types.js";
