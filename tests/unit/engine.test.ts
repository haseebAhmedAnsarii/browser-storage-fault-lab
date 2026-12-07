import { describe, expect, it } from "vitest";
import { createStorageFaultLab } from "../../src/index.js";
import { MemoryStorage } from "./helpers/memory-storage.js";

describe("fault engine matching, triggers, errors, and lifecycle", () => {
  it("injects QuotaExceededError, SecurityError, InvalidStateError, UnknownError as DOMException", () => {
    const lab = createStorageFaultLab({
      faults: [
        {
          storage: "localStorage",
          operation: "setItem",
          key: "quota",
          error: "QuotaExceededError"
        },
        {
          storage: "localStorage",
          operation: "getItem",
          key: "security",
          error: "SecurityError"
        },
        {
          storage: "localStorage",
          operation: "removeItem",
          key: "invalid",
          error: "InvalidStateError"
        },
        {
          storage: "localStorage",
          operation: "clear",
          error: "UnknownError"
        }
      ]
    });

    const storage = lab.wrap(new MemoryStorage(), "localStorage");

    const captureError = (fn: () => unknown): unknown => {
      try {
        fn();
        return undefined;
      } catch (err) {
        return err;
      }
    };

    const quotaErr = captureError(() => storage.setItem("quota", "v"));
    expect(quotaErr).toBeInstanceOf(DOMException);
    expect((quotaErr as Error).name).toBe("QuotaExceededError");

    const securityErr = captureError(() => storage.getItem("security"));
    expect(securityErr).toBeInstanceOf(DOMException);
    expect((securityErr as Error).name).toBe("SecurityError");

    const invalidErr = captureError(() => storage.removeItem("invalid"));
    expect(invalidErr).toBeInstanceOf(DOMException);
    expect((invalidErr as Error).name).toBe("InvalidStateError");

    const unknownErr = captureError(() => storage.clear());
    expect(unknownErr).toBeInstanceOf(DOMException);
    expect((unknownErr as Error).name).toBe("UnknownError");
  });

  it("injects custom storage errors preserving name and message", () => {
    const lab = createStorageFaultLab({
      faults: [
        {
          storage: "sessionStorage",
          operation: "getItem",
          key: "payload",
          error: {
            name: "CorruptedStoragePayloadError",
            message: "Stored JSON payload is malformed"
          }
        }
      ]
    });

    const session = lab.wrap(new MemoryStorage(), "sessionStorage");
    let thrown: unknown;
    try {
      session.getItem("payload");
    } catch (err) {
      thrown = err;
    }

    expect(thrown).toBeInstanceOf(Error);
    expect((thrown as Error).name).toBe("CorruptedStoragePayloadError");
    expect((thrown as Error).message).toBe("Stored JSON payload is malformed");
  });

  it("targets localStorage and sessionStorage independently and matches exact keys", () => {
    const lab = createStorageFaultLab({
      faults: [
        {
          storage: "localStorage",
          operation: "setItem",
          key: "user-draft",
          error: "QuotaExceededError"
        },
        {
          storage: "sessionStorage",
          operation: "setItem",
          key: "",
          error: "SecurityError"
        }
      ]
    });

    const local = lab.wrap(new MemoryStorage(), "localStorage");
    const session = lab.wrap(new MemoryStorage(), "sessionStorage");

    expect(() => local.setItem("user-draft", "a")).toThrow(/quota/i);
    expect(() => local.setItem("user-draft-2", "b")).not.toThrow();
    expect(() => session.setItem("user-draft", "c")).not.toThrow();
    expect(() => session.setItem("", "empty-key")).toThrow(/security/i);

    expect(local.getItem("user-draft-2")).toBe("b");
    expect(session.getItem("user-draft")).toBe("c");
  });

  it("supports always, once, nth, and every triggers deterministically", () => {
    const lab = createStorageFaultLab({
      faults: [
        {
          id: "always-rule",
          storage: "localStorage",
          operation: "setItem",
          key: "k-always",
          error: "QuotaExceededError",
          trigger: { type: "always" }
        },
        {
          id: "once-rule",
          storage: "localStorage",
          operation: "setItem",
          key: "k-once",
          error: "QuotaExceededError",
          trigger: { type: "once" }
        },
        {
          id: "nth-rule",
          storage: "localStorage",
          operation: "setItem",
          key: "k-nth",
          error: "SecurityError",
          trigger: { type: "nth", call: 3 }
        },
        {
          id: "every-rule",
          storage: "localStorage",
          operation: "setItem",
          key: "k-every",
          error: "InvalidStateError",
          trigger: { type: "every", interval: 2 }
        }
      ]
    });

    const storage = lab.wrap(new MemoryStorage(), "localStorage");

    expect(() => storage.setItem("k-always", "1")).toThrow();
    expect(() => storage.setItem("k-always", "2")).toThrow();
    expect(() => storage.setItem("k-always", "3")).toThrow();

    expect(() => storage.setItem("k-once", "1")).toThrow();
    expect(() => storage.setItem("k-once", "2")).not.toThrow();
    expect(() => storage.setItem("k-once", "3")).not.toThrow();

    expect(() => storage.setItem("k-nth", "1")).not.toThrow();
    expect(() => storage.setItem("k-nth", "2")).not.toThrow();
    expect(() => storage.setItem("k-nth", "3")).toThrow();
    expect(() => storage.setItem("k-nth", "4")).not.toThrow();

    expect(() => storage.setItem("k-every", "1")).not.toThrow();
    expect(() => storage.setItem("k-every", "2")).toThrow();
    expect(() => storage.setItem("k-every", "3")).not.toThrow();
    expect(() => storage.setItem("k-every", "4")).toThrow();
  });

  it("evaluates multiple matching rules in declaration order without blocking fallback rules", () => {
    const lab = createStorageFaultLab({
      faults: [
        {
          id: "first-nth-2",
          storage: "localStorage",
          operation: "setItem",
          key: "draft",
          error: "QuotaExceededError",
          trigger: { type: "nth", call: 2 }
        },
        {
          id: "second-once",
          storage: "localStorage",
          operation: "setItem",
          key: "draft",
          error: "SecurityError",
          trigger: { type: "once" }
        },
        {
          id: "third-every-3",
          storage: "localStorage",
          operation: "setItem",
          error: "InvalidStateError",
          trigger: { type: "every", interval: 3 }
        }
      ]
    });

    const storage = lab.wrap(new MemoryStorage(), "localStorage");

    // Call 1: rule 1 occ=1 (no), rule 2 occ=1 (triggers SecurityError)
    expect(() => storage.setItem("draft", "v1")).toThrow(/security/i);
    // Call 2: rule 1 occ=2 (triggers QuotaExceededError; rules 2 and 3 not evaluated)
    expect(() => storage.setItem("draft", "v2")).toThrow(/quota/i);
    // Call 3: rule 1 occ=3 (no), rule 2 occ=2 (no), rule 3 occ=1 (no) -> succeeds
    expect(() => storage.setItem("draft", "v3")).not.toThrow();
    // Call 4: rule 1 occ=4 (no), rule 2 occ=3 (no), rule 3 occ=2 (no) -> succeeds
    expect(() => storage.setItem("draft", "v4")).not.toThrow();
    // Call 5: rule 1 occ=5 (no), rule 2 occ=4 (no), rule 3 occ=3 (triggers InvalidStateError)
    expect(() => storage.setItem("draft", "v5")).toThrow(/invalid state/i);

    expect(lab.getEvents().map((e) => e.ruleId)).toEqual([
      "second-once",
      "first-nth-2",
      "third-every-3"
    ]);
  });

  it("honors enabled/disable state and reset() behavior", () => {
    const lab = createStorageFaultLab({
      enabled: false,
      faults: [
        {
          id: "once-rule",
          storage: "localStorage",
          operation: "setItem",
          error: "QuotaExceededError",
          trigger: { type: "once" }
        }
      ]
    });

    const storage = lab.wrap(new MemoryStorage(), "localStorage");

    // While disabled, operations succeed and occurrence counter does not advance.
    storage.setItem("a", "1");
    expect(lab.getEvents()).toHaveLength(0);

    lab.enable();
    expect(() => storage.setItem("b", "2")).toThrow();
    expect(() => storage.setItem("c", "3")).not.toThrow();
    expect(lab.getEvents()).toHaveLength(1);

    lab.disable();
    expect(() => storage.setItem("d", "4")).not.toThrow();

    lab.reset();
    expect(lab.getEvents()).toHaveLength(0);

    // Re-enabling after reset fires "once" again because counters were reset.
    lab.enable();
    expect(() => storage.setItem("e", "5")).toThrow();
    expect(lab.getEvents()).toHaveLength(1);
  });
});
