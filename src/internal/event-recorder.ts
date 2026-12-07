import type { StorageFaultEvent } from "../types.js";

export type FaultEventListener = (event: StorageFaultEvent) => void;

interface SubscriptionEntry {
  active: boolean;
  readonly listener: FaultEventListener;
}

function cloneEvent(event: StorageFaultEvent): StorageFaultEvent {
  return { ...event };
}

/**
 * Stores bounded diagnostic fault events and notifies listeners safely.
 *
 * Listener exceptions are isolated so observers cannot disrupt storage calls,
 * and every returned or emitted event is defensively copied.
 */
export class EventRecorder {
  private readonly maxEvents: number;
  private readonly events: StorageFaultEvent[] = [];
  private readonly subscriptions: SubscriptionEntry[] = [];
  private onFaultCallback: FaultEventListener | undefined;

  constructor(maxEvents: number, onFault?: FaultEventListener) {
    this.maxEvents = maxEvents;
    this.onFaultCallback = onFault;
  }

  record(event: StorageFaultEvent): void {
    const storedEvent = cloneEvent(event);

    if (this.maxEvents > 0) {
      while (this.events.length >= this.maxEvents) {
        this.events.shift();
      }
      this.events.push(storedEvent);
    }

    if (this.onFaultCallback !== undefined) {
      try {
        this.onFaultCallback(cloneEvent(storedEvent));
      } catch {
        // Isolate observer errors from storage operations.
      }
    }

    if (this.subscriptions.length > 0) {
      const snapshot = [...this.subscriptions];
      for (const entry of snapshot) {
        if (!entry.active) {
          continue;
        }
        try {
          entry.listener(cloneEvent(storedEvent));
        } catch {
          // Isolate subscriber errors from storage operations and sibling listeners.
        }
      }
    }
  }

  getEvents(): readonly StorageFaultEvent[] {
    return this.events.map(cloneEvent);
  }

  clearEvents(): void {
    this.events.length = 0;
  }

  subscribe(listener: FaultEventListener): () => void {
    if (typeof listener !== "function") {
      throw new TypeError("Fault event subscriber must be a function.");
    }

    const entry: SubscriptionEntry = {
      active: true,
      listener
    };
    this.subscriptions.push(entry);

    return () => {
      if (!entry.active) {
        return;
      }
      entry.active = false;
      const index = this.subscriptions.indexOf(entry);
      if (index !== -1) {
        this.subscriptions.splice(index, 1);
      }
    };
  }

  dispose(): void {
    this.events.length = 0;
    for (const entry of this.subscriptions) {
      entry.active = false;
    }
    this.subscriptions.length = 0;
    this.onFaultCallback = undefined;
  }
}
