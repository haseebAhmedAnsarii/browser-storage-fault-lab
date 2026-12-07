import { describe, expect, it } from "vitest";
import { createStorageFaultLab } from "../../src/index.js";
import type { StorageFaultLabOptions } from "../../src/index.js";
import { MemoryStorage } from "./helpers/memory-storage.js";

describe("configuration validation and SSR safety", () => {
  it("imports and runs safely in Node SSR without window or Storage globals", () => {
    expect(typeof globalThis.window).toBe("undefined");

    const lab = createStorageFaultLab({
      faults: [
        {
          storage: "localStorage",
          operation: "setItem",
          error: "QuotaExceededError"
        }
      ]
    });

    const storage = lab.wrap(new MemoryStorage(), "localStorage");
    expect(() => storage.setItem("draft", "hello")).toThrow(/quota/i);
    expect(() => lab.install()).toThrow(/window/i);
    lab.dispose();
  });

  it("rejects invalid top-level options", () => {
    expect(() =>
      createStorageFaultLab(null as unknown as StorageFaultLabOptions)
    ).toThrow(TypeError);
    expect(() =>
      createStorageFaultLab([] as unknown as StorageFaultLabOptions)
    ).toThrow(TypeError);
    expect(() =>
      createStorageFaultLab({
        enabled: "yes" as unknown as boolean
      })
    ).toThrow(TypeError);
    expect(() =>
      createStorageFaultLab({
        includeKeys: 1 as unknown as boolean
      })
    ).toThrow(TypeError);
    expect(() =>
      createStorageFaultLab({
        onFault: "nope" as unknown as () => void
      })
    ).toThrow(TypeError);
    expect(() =>
      createStorageFaultLab({
        faults: {} as unknown as []
      })
    ).toThrow(TypeError);
  });

  it("rejects invalid maxEvents values", () => {
    expect(() => createStorageFaultLab({ maxEvents: -1 })).toThrow(RangeError);
    expect(() => createStorageFaultLab({ maxEvents: 1.5 })).toThrow(RangeError);
    expect(() => createStorageFaultLab({ maxEvents: Number.NaN })).toThrow(
      RangeError
    );
    expect(() =>
      createStorageFaultLab({ maxEvents: Number.POSITIVE_INFINITY })
    ).toThrow(RangeError);
    expect(() =>
      createStorageFaultLab({ maxEvents: "10" as unknown as number })
    ).toThrow(RangeError);

    expect(() => createStorageFaultLab({ maxEvents: 0 })).not.toThrow();
  });

  it("rejects invalid rules, triggers, errors, and duplicate rule ids", () => {
    expect(() =>
      createStorageFaultLab({
        faults: [null as unknown as never]
      })
    ).toThrow(TypeError);

    expect(() =>
      createStorageFaultLab({
        faults: [
          {
            id: "",
            storage: "localStorage",
            operation: "setItem",
            error: "QuotaExceededError"
          }
        ]
      })
    ).toThrow(TypeError);

    expect(() =>
      createStorageFaultLab({
        faults: [
          {
            id: "dup",
            storage: "localStorage",
            operation: "setItem",
            error: "QuotaExceededError"
          },
          {
            id: "dup",
            storage: "sessionStorage",
            operation: "getItem",
            error: "SecurityError"
          }
        ]
      })
    ).toThrow(/Duplicate fault rule id/i);

    expect(() =>
      createStorageFaultLab({
        faults: [
          {
            storage: "indexedDB" as unknown as "localStorage",
            operation: "setItem",
            error: "QuotaExceededError"
          }
        ]
      })
    ).toThrow(TypeError);

    expect(() =>
      createStorageFaultLab({
        faults: [
          {
            storage: "localStorage",
            operation: "key" as unknown as "getItem",
            error: "QuotaExceededError"
          }
        ]
      })
    ).toThrow(TypeError);

    expect(() =>
      createStorageFaultLab({
        faults: [
          {
            storage: "localStorage",
            operation: "clear",
            key: "not-allowed"
          } as unknown as never
        ]
      })
    ).toThrow(TypeError);

    expect(() =>
      createStorageFaultLab({
        faults: [
          {
            storage: "localStorage",
            operation: "setItem",
            key: 123 as unknown as string,
            error: "QuotaExceededError"
          }
        ]
      })
    ).toThrow(TypeError);

    expect(() =>
      createStorageFaultLab({
        faults: [
          {
            storage: "localStorage",
            operation: "setItem",
            error: "NotARealError" as unknown as "QuotaExceededError"
          }
        ]
      })
    ).toThrow(TypeError);

    expect(() =>
      createStorageFaultLab({
        faults: [
          {
            storage: "localStorage",
            operation: "setItem",
            error: { name: "   ", message: "bad" }
          }
        ]
      })
    ).toThrow(TypeError);

    expect(() =>
      createStorageFaultLab({
        faults: [
          {
            storage: "localStorage",
            operation: "setItem",
            error: { name: "CustomError", message: 42 as unknown as string }
          }
        ]
      })
    ).toThrow(TypeError);

    expect(() =>
      createStorageFaultLab({
        faults: [
          {
            storage: "localStorage",
            operation: "setItem",
            error: "QuotaExceededError",
            trigger: { type: "nth", call: 0 }
          }
        ]
      })
    ).toThrow(RangeError);

    expect(() =>
      createStorageFaultLab({
        faults: [
          {
            storage: "localStorage",
            operation: "setItem",
            error: "QuotaExceededError",
            trigger: { type: "every", interval: -2 }
          }
        ]
      })
    ).toThrow(RangeError);

    expect(() =>
      createStorageFaultLab({
        faults: [
          {
            storage: "localStorage",
            operation: "setItem",
            error: "QuotaExceededError",
            trigger: { type: "random" } as unknown as never
          }
        ]
      })
    ).toThrow(TypeError);
  });

  it("defensively clones caller fault rules and avoids auto-id collisions", () => {
    const customError = { name: "CorruptError", message: "initial message" };
    const faults = [
      {
        storage: "localStorage" as const,
        operation: "setItem" as const,
        error: customError
      },
      {
        id: "rule-1",
        storage: "localStorage" as const,
        operation: "getItem" as const,
        error: "SecurityError" as const
      }
    ];

    const lab = createStorageFaultLab({ faults });
    customError.message = "mutated after init";
    faults.pop();

    const local = lab.wrap(new MemoryStorage(), "localStorage");

    try {
      local.setItem("a", "1");
    } catch (error) {
      expect((error as Error).message).toBe("initial message");
    }

    expect(() => local.getItem("a")).toThrow();

    const events = lab.getEvents();
    expect(events).toHaveLength(2);
    expect(events[0]?.ruleId).not.toBe(events[1]?.ruleId);
    expect(events[1]?.ruleId).toBe("rule-1");
  });
});
