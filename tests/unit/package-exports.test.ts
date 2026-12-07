import { readFile } from "node:fs/promises";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { describe, expect, it } from "vitest";
import { MemoryStorage } from "./helpers/memory-storage.js";

const rootDir = path.resolve(import.meta.dirname, "../..");

describe("built package exports and SSR safety", () => {
  it("loads core and playwright entry points from dist without browser globals or runtime dependencies", async () => {
    const pkgRaw = await readFile(path.join(rootDir, "package.json"), "utf8");
    const pkg = JSON.parse(pkgRaw) as {
      dependencies?: Record<string, string>;
      exports: Record<string, { default: string; types: string }>;
    };

    expect(pkg.dependencies).toBeUndefined();

    const coreEntryPath = path.join(rootDir, pkg.exports["."].default);
    const coreModule = (await import(
      pathToFileURL(coreEntryPath).href
    )) as typeof import("../../src/index.js");

    expect(typeof coreModule.createStorageFaultLab).toBe("function");

    // Importing must not attach globals in SSR.
    expect(typeof globalThis.window).toBe("undefined");

    const lab = coreModule.createStorageFaultLab({
      faults: [
        {
          storage: "localStorage",
          operation: "setItem",
          error: "QuotaExceededError"
        }
      ]
    });

    const wrapped = lab.wrap(new MemoryStorage(), "localStorage");
    expect(() => wrapped.setItem("k", "v")).toThrow(/quota/i);

    const pwEntryPath = path.join(rootDir, pkg.exports["./playwright"].default);
    const pwModule = (await import(
      pathToFileURL(pwEntryPath).href
    )) as typeof import("../../src/playwright/index.js");

    expect(typeof pwModule.installStorageFaults).toBe("function");

    // Verify built playwright bundle has no runtime import from @playwright/test.
    const pwBuiltCode = await readFile(pwEntryPath, "utf8");
    expect(pwBuiltCode).not.toMatch(/from\s+["']@playwright\/test["']/);

    // Verify Node self-referencing package exports resolution works too.
    const selfCore = await import("browser-storage-fault-lab");
    expect(typeof selfCore.createStorageFaultLab).toBe("function");

    const selfPlaywright = await import("browser-storage-fault-lab/playwright");
    expect(typeof selfPlaywright.installStorageFaults).toBe("function");
  });
});
