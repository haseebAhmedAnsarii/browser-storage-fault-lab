import { JSDOM } from "jsdom";
import vm from "node:vm";
import { describe, expect, it } from "vitest";
import {
  bootstrapStorageFaultsInPage,
  clearEventsInPage,
  disableInstanceInPage,
  readEventsInPage,
  restoreCurrentDocumentInPage,
  type SerializableBootstrapConfig
} from "../../src/playwright/install-in-page.js";
import { installStorageFaults } from "../../src/playwright/index.js";
import type { Page } from "@playwright/test";

describe("Playwright serializable bootstrap and handle validation", () => {
  it("executes bootstrap helpers cleanly in an isolated VM context via .toString()", () => {
    const dom = new JSDOM("<!doctype html><html><body></body></html>", {
      url: "https://example.test/"
    });

    try {
      const win = dom.window;
      const context = vm.createContext({
        globalThis: undefined as unknown,
        window: win,
        Storage: win.Storage,
        DOMException: win.DOMException,
        Symbol,
        Object,
        Array,
        Error,
        TypeError,
        WeakMap,
        Reflect,
        String,
        Math,
        Date
      });
      context.globalThis = win;

      const config: SerializableBootstrapConfig = {
        instanceId: "vm-test-1",
        faults: [
          {
            id: "quota-vm",
            storage: "localStorage",
            operation: "setItem",
            key: "draft",
            error: "QuotaExceededError",
            trigger: { type: "once" }
          }
        ],
        enabled: true,
        maxEvents: 50,
        includeKeys: true
      };

      const runSerialized = <TArgs extends unknown[], TResult>(
        fn: (...args: TArgs) => TResult,
        ...args: TArgs
      ): TResult => {
        const script = new vm.Script(`(${fn.toString()})`);
        const compiled = script.runInContext(context) as (
          ...callArgs: TArgs
        ) => TResult;
        return compiled(...args);
      };

      runSerialized(bootstrapStorageFaultsInPage, config);

      // Should throw QuotaExceededError on first matching call and record event.
      expect(() => win.localStorage.setItem("draft", "secret")).toThrow(
        /quota/i
      );
      const eventsAfterFirst = runSerialized(readEventsInPage, "vm-test-1");
      expect(eventsAfterFirst).toHaveLength(1);
      expect(eventsAfterFirst[0]?.event.ruleId).toBe("quota-vm");
      expect(eventsAfterFirst[0]?.event.key).toBe("draft");
      expect(JSON.stringify(eventsAfterFirst[0])).not.toContain("secret");

      // Second call succeeds because trigger is "once".
      win.localStorage.setItem("draft", "saved");
      expect(win.localStorage.getItem("draft")).toBe("saved");

      // Clear events in page.
      runSerialized(clearEventsInPage, "vm-test-1");
      expect(runSerialized(readEventsInPage, "vm-test-1")).toEqual([]);

      // Disable and restore current document cleanly.
      runSerialized(disableInstanceInPage, "vm-test-1");
      runSerialized(restoreCurrentDocumentInPage, "vm-test-1");
    } finally {
      dom.window.close();
    }
  });

  it("validates Playwright Page and rejects non-serializable onFault option", async () => {
    await expect(
      installStorageFaults(null as unknown as Page)
    ).rejects.toThrow(TypeError);

    const fakePage = {
      addInitScript: async () => undefined,
      evaluate: async () => undefined
    } as unknown as Page;

    await expect(
      installStorageFaults(fakePage, {
        onFault: () => undefined
      } as unknown as never)
    ).rejects.toThrow(/non-serializable/i);

    await expect(
      installStorageFaults(fakePage, {
        faults: [
          {
            storage: "localStorage",
            operation: "setItem",
            error: "QuotaExceededError",
            trigger: { type: "nth", call: 0 }
          }
        ]
      })
    ).rejects.toThrow(RangeError);
  });
});
