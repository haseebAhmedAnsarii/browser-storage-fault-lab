import { describe, expect, it, vi } from "vitest";
import { createStorageFaultLab, type StorageFaultEvent } from "../../src/index.js";
import { MemoryStorage } from "./helpers/memory-storage.js";

describe("event recording, privacy, limits, and subscriptions", () => {
  it("omits storage keys by default and never stores values", () => {
    const received: StorageFaultEvent[] = [];
    const lab = createStorageFaultLab({
      faults: [
        {
          id: "secret-rule",
          storage: "localStorage",
          operation: "setItem",
          error: "QuotaExceededError"
        }
      ],
      onFault(event) {
        received.push(event);
      }
    });

    const storage = lab.wrap(new MemoryStorage(), "localStorage");
    expect(() => storage.setItem("auth-token", "super-secret-value")).toThrow();

    const events = lab.getEvents();
    expect(events).toHaveLength(1);
    const event = events[0]!;

    expect(event.ruleId).toBe("secret-rule");
    expect(event.storage).toBe("localStorage");
    expect(event.operation).toBe("setItem");
    expect(event.errorName).toBe("QuotaExceededError");
    expect(event.occurrence).toBe(1);
    expect(typeof event.timestamp).toBe("number");
    expect("key" in event).toBe(false);
    expect(JSON.stringify(event)).not.toContain("auth-token");
    expect(JSON.stringify(event)).not.toContain("super-secret-value");
    expect(received).toHaveLength(1);
    expect("key" in received[0]!).toBe(false);
  });

  it("includes storage keys only when includeKeys is explicitly enabled (and never for clear)", () => {
    const lab = createStorageFaultLab({
      includeKeys: true,
      faults: [
        {
          id: "set-rule",
          storage: "localStorage",
          operation: "setItem",
          error: "QuotaExceededError"
        },
        {
          id: "clear-rule",
          storage: "localStorage",
          operation: "clear",
          error: "SecurityError"
        }
      ]
    });

    const storage = lab.wrap(new MemoryStorage(), "localStorage");
    expect(() => storage.setItem("user-draft", "secret-body")).toThrow();
    expect(() => storage.clear()).toThrow();

    const events = lab.getEvents();
    expect(events).toHaveLength(2);
    expect(events[0]?.key).toBe("user-draft");
    expect(JSON.stringify(events[0])).not.toContain("secret-body");
    expect("key" in events[1]!).toBe(false);
  });

  it("enforces maxEvents history bounds and clearEvents()", () => {
    const lab = createStorageFaultLab({
      maxEvents: 2,
      includeKeys: true,
      faults: [
        {
          storage: "localStorage",
          operation: "setItem",
          error: "QuotaExceededError"
        }
      ]
    });

    const storage = lab.wrap(new MemoryStorage(), "localStorage");
    for (const k of ["k1", "k2", "k3"]) {
      expect(() => storage.setItem(k, "val")).toThrow();
    }

    const events = lab.getEvents();
    expect(events).toHaveLength(2);
    expect(events.map((e) => e.key)).toEqual(["k2", "k3"]);
    expect(events.map((e) => e.occurrence)).toEqual([2, 3]);

    lab.clearEvents();
    expect(lab.getEvents()).toEqual([]);
  });

  it("supports maxEvents: 0 while still notifying subscribers", () => {
    const listener = vi.fn();
    const lab = createStorageFaultLab({
      maxEvents: 0,
      faults: [
        {
          storage: "localStorage",
          operation: "setItem",
          error: "QuotaExceededError"
        }
      ]
    });

    lab.subscribe(listener);
    const storage = lab.wrap(new MemoryStorage(), "localStorage");
    expect(() => storage.setItem("k", "v")).toThrow();

    expect(lab.getEvents()).toEqual([]);
    expect(listener).toHaveBeenCalledTimes(1);
  });

  it("returns defensive copies so external mutation cannot corrupt recorded history", () => {
    const lab = createStorageFaultLab({
      includeKeys: true,
      faults: [
        {
          storage: "localStorage",
          operation: "setItem",
          error: "QuotaExceededError"
        }
      ]
    });

    let listenerReceived: StorageFaultEvent | undefined;
    lab.subscribe((ev) => {
      listenerReceived = ev;
      ev.ruleId = "tampered";
    });

    const storage = lab.wrap(new MemoryStorage(), "localStorage");
    expect(() => storage.setItem("k1", "v1")).toThrow();

    expect(listenerReceived?.ruleId).toBe("tampered");

    const snapshot = lab.getEvents() as StorageFaultEvent[];
    expect(snapshot[0]?.ruleId).toBe("rule-1");
    snapshot[0]!.ruleId = "mutated-copy";
    snapshot.pop();

    const freshSnapshot = lab.getEvents();
    expect(freshSnapshot).toHaveLength(1);
    expect(freshSnapshot[0]?.ruleId).toBe("rule-1");
  });

  it("isolates listener and onFault errors and supports clean unsubscribe and dispose", () => {
    const healthyCalls: string[] = [];
    const lab = createStorageFaultLab({
      faults: [
        {
          storage: "localStorage",
          operation: "setItem",
          error: "QuotaExceededError"
        }
      ],
      onFault() {
        throw new Error("onFault observer exploded");
      }
    });

    const throwingUnsub = lab.subscribe(() => {
      throw new Error("subscriber observer exploded");
    });

    const healthyUnsub = lab.subscribe((event) => {
      healthyCalls.push(`${event.ruleId}:${event.occurrence}`);
    });

    // Duplicate registration of same callback receives independent subscription handles.
    const secondHealthyUnsub = lab.subscribe((event) => {
      healthyCalls.push(`dup:${event.occurrence}`);
    });

    const storage = lab.wrap(new MemoryStorage(), "localStorage");

    let caughtError: unknown;
    try {
      storage.setItem("draft", "hello");
    } catch (err) {
      caughtError = err;
    }

    expect(caughtError).toBeInstanceOf(DOMException);
    expect((caughtError as Error).name).toBe("QuotaExceededError");
    expect(healthyCalls).toEqual(["rule-1:1", "dup:1"]);

    throwingUnsub();
    healthyUnsub();
    healthyUnsub(); // idempotent

    expect(() => storage.setItem("draft", "hello2")).toThrow();
    expect(healthyCalls).toEqual(["rule-1:1", "dup:1", "dup:2"]);

    secondHealthyUnsub();
    expect(() => lab.subscribe("bad" as unknown as () => void)).toThrow(
      TypeError
    );

    lab.dispose();
    expect(lab.getEvents()).toEqual([]);
    expect(() => storage.setItem("draft", "after-dispose")).not.toThrow();
    expect(healthyCalls).toEqual(["rule-1:1", "dup:1", "dup:2"]);
  });
});
