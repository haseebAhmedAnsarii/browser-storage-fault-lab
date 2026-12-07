import { JSDOM } from "jsdom";
import { afterEach, describe, expect, it } from "vitest";
import { createStorageFaultLab } from "../../src/index.js";

function createTestDom(): JSDOM {
  return new JSDOM("<!doctype html><html><body></body></html>", {
    url: "https://example.test/"
  });
}

describe("native Storage.prototype interceptor", () => {
  const cleanups: Array<() => void> = [];

  afterEach(() => {
    while (cleanups.length > 0) {
      const cleanup = cleanups.pop();
      cleanup?.();
    }
  });

  it("intercepts localStorage and sessionStorage distinctly and restores exact descriptors on uninstall", () => {
    const dom = createTestDom();
    cleanups.push(() => dom.window.close());

    const win = dom.window as unknown as Window;
    const proto = win.Storage.prototype;

    const originalDescriptors = {
      getItem: Object.getOwnPropertyDescriptor(proto, "getItem"),
      setItem: Object.getOwnPropertyDescriptor(proto, "setItem"),
      removeItem: Object.getOwnPropertyDescriptor(proto, "removeItem"),
      clear: Object.getOwnPropertyDescriptor(proto, "clear")
    };

    const lab = createStorageFaultLab({
      includeKeys: true,
      faults: [
        {
          storage: "localStorage",
          operation: "setItem",
          key: "draft",
          error: "QuotaExceededError"
        },
        {
          storage: "sessionStorage",
          operation: "removeItem",
          key: "session-key",
          error: "SecurityError"
        }
      ]
    });

    lab.install(win);
    cleanups.push(() => lab.dispose());

    expect(() => win.localStorage.setItem("draft", "v1")).toThrow(/quota/i);
    expect(win.localStorage.getItem("draft")).toBeNull();

    // Unmatched key and sessionStorage setItem succeed.
    win.localStorage.setItem("other", "ok");
    win.sessionStorage.setItem("draft", "session-ok");
    win.sessionStorage.setItem("session-key", "keep");

    expect(win.localStorage.getItem("other")).toBe("ok");
    expect(win.sessionStorage.getItem("draft")).toBe("session-ok");
    expect(() => win.sessionStorage.removeItem("session-key")).toThrow(
      /security/i
    );
    expect(win.sessionStorage.getItem("session-key")).toBe("keep");

    expect(lab.getEvents()).toHaveLength(2);

    lab.uninstall();
    // Idempotent second uninstall
    lab.uninstall();

    expect(Object.getOwnPropertyDescriptor(proto, "getItem")).toEqual(
      originalDescriptors.getItem
    );
    expect(Object.getOwnPropertyDescriptor(proto, "setItem")).toEqual(
      originalDescriptors.setItem
    );
    expect(Object.getOwnPropertyDescriptor(proto, "removeItem")).toEqual(
      originalDescriptors.removeItem
    );
    expect(Object.getOwnPropertyDescriptor(proto, "clear")).toEqual(
      originalDescriptors.clear
    );

    // Native behavior is fully restored.
    win.localStorage.setItem("draft", "restored");
    expect(win.localStorage.getItem("draft")).toBe("restored");
  });

  it("preserves native behavior for unrelated Storage objects and handles incorrect receivers safely", () => {
    const dom1 = createTestDom();
    const dom2 = createTestDom();
    cleanups.push(() => dom2.window.close());
    cleanups.push(() => dom1.window.close());

    const win1 = dom1.window as unknown as Window;
    const win2 = dom2.window as unknown as Window;

    const lab = createStorageFaultLab({
      faults: [
        {
          storage: "localStorage",
          operation: "setItem",
          error: "QuotaExceededError"
        }
      ]
    });

    lab.install(win1);
    cleanups.push(() => lab.dispose());

    // Unrelated Storage object inheriting from Storage.prototype
    const unrelated = Object.create(win1.Storage.prototype) as Storage;
    expect(() =>
      win1.Storage.prototype.setItem.call(unrelated, "k", "v")
    ).toThrow(TypeError);

    // Invalid receivers: plain object, null, undefined, Storage.prototype itself
    expect(() => win1.Storage.prototype.setItem.call({}, "k", "v")).toThrow(
      TypeError
    );
    expect(() =>
      win1.Storage.prototype.setItem.call(null, "k", "v")
    ).toThrow(TypeError);
    expect(() =>
      win1.Storage.prototype.setItem.call(undefined, "k", "v")
    ).toThrow(TypeError);
    expect(() =>
      win1.Storage.prototype.setItem.call(win1.Storage.prototype, "k", "v")
    ).toThrow(TypeError);

    const detachedSetItem = win1.localStorage.setItem;
    expect(() => detachedSetItem("k", "v")).toThrow(TypeError);

    // Too few arguments preserves native WebIDL TypeError without triggering faults
    expect(() =>
      (win1.localStorage.setItem as unknown as (k: string) => void)("only-key")
    ).toThrow(TypeError);

    // Second window's localStorage is untouched
    win2.localStorage.setItem("k", "v");
    expect(win2.localStorage.getItem("k")).toBe("v");

    // None of the invalid receiver or unrelated calls should record fault events.
    expect(lab.getEvents()).toHaveLength(0);
  });

  it("prevents duplicate and conflicting installations", () => {
    const dom = createTestDom();
    cleanups.push(() => dom.window.close());
    const win = dom.window as unknown as Window;

    const lab1 = createStorageFaultLab({
      faults: [
        {
          storage: "localStorage",
          operation: "setItem",
          error: "QuotaExceededError"
        }
      ]
    });
    const lab2 = createStorageFaultLab({
      faults: [
        {
          storage: "localStorage",
          operation: "setItem",
          error: "SecurityError"
        }
      ]
    });

    lab1.install(win);
    cleanups.push(() => lab1.dispose());

    expect(() => lab1.install(win)).toThrow(/already installed/i);
    expect(() => lab2.install(win)).toThrow(/Another StorageFaultLab/i);

    lab1.uninstall();
    expect(() => lab2.install(win)).not.toThrow();
    cleanups.push(() => lab2.dispose());

    expect(() => win.localStorage.setItem("x", "y")).toThrow(/security/i);
  });

  it("rolls back partially completed installations if patching a method fails", () => {
    const dom = createTestDom();
    cleanups.push(() => dom.window.close());
    const win = dom.window as unknown as Window;
    const proto = win.Storage.prototype;

    const originalGetItem = Object.getOwnPropertyDescriptor(proto, "getItem");
    const originalSetItem = Object.getOwnPropertyDescriptor(proto, "setItem");

    // Make removeItem non-configurable so patching fails partway through.
    const originalRemoveItem = Object.getOwnPropertyDescriptor(
      proto,
      "removeItem"
    )!;
    Object.defineProperty(proto, "removeItem", {
      ...originalRemoveItem,
      configurable: false
    });

    const lab = createStorageFaultLab({
      faults: [
        {
          storage: "localStorage",
          operation: "setItem",
          error: "QuotaExceededError"
        }
      ]
    });

    expect(() => lab.install(win)).toThrow(/not configurable/i);

    // Previously patched getItem and setItem must be rolled back completely.
    expect(Object.getOwnPropertyDescriptor(proto, "getItem")).toEqual(
      originalGetItem
    );
    expect(Object.getOwnPropertyDescriptor(proto, "setItem")).toEqual(
      originalSetItem
    );

    // Confirm normal operation works and no stale registry entry remains.
    win.localStorage.setItem("k", "v");
    expect(win.localStorage.getItem("k")).toBe("v");
  });

  it("handles unreadable localStorage getter during install without crashing", () => {
    const dom = createTestDom();
    cleanups.push(() => dom.window.close());
    const win = dom.window as unknown as Window;

    const sessionRef = win.sessionStorage;
    const fakeWindow = {
      Storage: win.Storage,
      get localStorage(): Storage {
        throw new DOMException("Blocked", "SecurityError");
      },
      sessionStorage: sessionRef
    } as unknown as Window;

    const lab = createStorageFaultLab({
      faults: [
        {
          storage: "sessionStorage",
          operation: "setItem",
          error: "QuotaExceededError"
        }
      ]
    });

    expect(() => lab.install(fakeWindow)).not.toThrow();
    cleanups.push(() => lab.dispose());

    // Guard check: undefined localStorageRef must NOT match undefined receiver!
    const detachedSetItem = win.Storage.prototype.setItem;
    expect(() => detachedSetItem.call(undefined, "k", "v")).toThrow(TypeError);
    expect(lab.getEvents()).toHaveLength(0);

    // sessionStorage is still intercepted properly.
    expect(() => sessionRef.setItem("k", "v")).toThrow(/quota/i);
    expect(lab.getEvents()).toHaveLength(1);
  });

  it("does not double-trigger when install() and wrap() are combined on the same lab", () => {
    const dom = createTestDom();
    cleanups.push(() => dom.window.close());
    const win = dom.window as unknown as Window;

    const lab = createStorageFaultLab({
      faults: [
        {
          storage: "localStorage",
          operation: "setItem",
          error: "QuotaExceededError",
          trigger: { type: "nth", call: 2 }
        }
      ]
    });

    lab.install(win);
    cleanups.push(() => lab.dispose());

    const wrapped = lab.wrap(win.localStorage, "localStorage");

    // 1st call succeeds (if double-evaluated, 1st call would hit call: 2 and throw!)
    expect(() => wrapped.setItem("k", "v1")).not.toThrow();
    expect(win.localStorage.getItem("k")).toBe("v1");

    // 2nd call fails at occurrence 2.
    expect(() => wrapped.setItem("k", "v2")).toThrow(/quota/i);
    expect(win.localStorage.getItem("k")).toBe("v1");
  });
});
