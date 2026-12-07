import { describe, expect, it } from "vitest";
import { createStorageFaultLab } from "../../src/index.js";
import { MemoryStorage } from "./helpers/memory-storage.js";

describe("Storage wrapper adapter", () => {
  it("delegates successful operations and exposes length and key()", () => {
    const raw = new MemoryStorage();
    const lab = createStorageFaultLab({ faults: [] });
    const wrapped = lab.wrap(raw, "localStorage");

    expect(wrapped.length).toBe(0);
    wrapped.setItem("a", "1");
    wrapped.setItem("b", "2");

    expect(wrapped.length).toBe(2);
    expect(wrapped.key(0)).toBe("a");
    expect(wrapped.key(1)).toBe("b");
    expect(wrapped.key(2)).toBeNull();
    expect(wrapped.getItem("a")).toBe("1");

    wrapped.removeItem("a");
    expect(wrapped.getItem("a")).toBeNull();
    expect(wrapped.length).toBe(1);

    wrapped.clear();
    expect(wrapped.length).toBe(0);
    expect(raw.snapshot()).toEqual({});
  });

  it("never mutates underlying storage when setItem, removeItem, or clear fails", () => {
    const raw = new MemoryStorage();
    raw.setItem("existing", "original-value");
    raw.setItem("keep-me", "safe");

    const lab = createStorageFaultLab({
      faults: [
        {
          storage: "localStorage",
          operation: "setItem",
          key: "existing",
          error: "QuotaExceededError"
        },
        {
          storage: "localStorage",
          operation: "setItem",
          key: "new-key",
          error: "QuotaExceededError"
        },
        {
          storage: "localStorage",
          operation: "removeItem",
          key: "existing",
          error: "SecurityError"
        },
        {
          storage: "localStorage",
          operation: "clear",
          error: "InvalidStateError"
        }
      ]
    });

    const wrapped = lab.wrap(raw, "localStorage");

    expect(() => wrapped.setItem("existing", "overwritten")).toThrow();
    expect(() => wrapped.setItem("new-key", "inserted")).toThrow();
    expect(() => wrapped.removeItem("existing")).toThrow();
    expect(() => wrapped.clear()).toThrow();

    expect(raw.snapshot()).toEqual({
      existing: "original-value",
      "keep-me": "safe"
    });
  });

  it("works when wrapped methods are destructured and coerces non-string keys like Web Storage", () => {
    const raw = new MemoryStorage();
    const lab = createStorageFaultLab({
      faults: [
        {
          storage: "localStorage",
          operation: "setItem",
          key: "42",
          error: "QuotaExceededError"
        }
      ]
    });

    const wrapped = lab.wrap(raw, "localStorage");
    const { setItem, getItem } = wrapped;

    setItem("ok", "value");
    expect(getItem("ok")).toBe("value");
    expect(() => setItem(42 as unknown as string, "val")).toThrow();
  });

  it("validates storage instance and storage kind in wrap()", () => {
    const lab = createStorageFaultLab();

    expect(() =>
      lab.wrap(null as unknown as Storage, "localStorage")
    ).toThrow(TypeError);
    expect(() =>
      lab.wrap({ getItem: () => null } as unknown as Storage, "localStorage")
    ).toThrow(TypeError);
    expect(() =>
      lab.wrap(new MemoryStorage(), "cookies" as unknown as "localStorage")
    ).toThrow(TypeError);
  });
});
