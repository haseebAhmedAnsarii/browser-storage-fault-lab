# Browser Storage Fault Lab

A lightweight, zero-dependency, framework-independent TypeScript library for simulating browser Web Storage failures (`localStorage` and `sessionStorage`) in unit tests, component tests, and Playwright end-to-end tests.

## Why Browser Storage Fault Lab?

Frontend applications often fail silently or lose user data when `localStorage` or `sessionStorage` throws `QuotaExceededError`, `SecurityError`, `InvalidStateError`, or custom errors. Manually filling storage quotas or toggling browser privacy flags in automated tests is slow and flaky.

`browser-storage-fault-lab` gives you deterministic, controllable fault injection without modifying your production runtime or adding framework dependencies.

## Features

- **Zero runtime dependencies** in the core package (no React or Next.js runtime dependency).
- **Dual fault injection modes** powered by one centralized fault engine:
  - **Wrapper adapter (`lab.wrap`)** implementing the standard `Storage` interface.
  - **Native API interception (`lab.install` / `lab.uninstall`)** patching `Storage.prototype` cleanly with descriptor preservation, conflict detection, and atomic rollback.
- **Deterministic trigger rules**: `always`, `once`, `nth`, and `every`, evaluated in declaration order.
- **Browser-compatible exceptions**: emits real `DOMException` instances when available (preserving `name` and `message`), plus custom error definitions.
- **Privacy-first event monitoring**: records bounded diagnostic metadata (`StorageFaultEvent`), never records stored values, omits storage keys by default (`includeKeys` is opt-in), returns defensive copies, and isolates observer errors.
- **SSR-safe & side-effect-free imports**: importing the package or creating a lab never mutates globals and works cleanly in Node.js / Next.js SSR environments.
- **First-class Playwright entry point (`browser-storage-fault-lab/playwright`)**: injects serializable faults via `page.addInitScript()` before application scripts run.

---

## Installation

```bash
npm install -D browser-storage-fault-lab
```

If you use the Playwright integration (`browser-storage-fault-lab/playwright`), ensure `@playwright/test` is installed in your project (it is an optional peer dependency and is not required for core usage).

---

## Quick Start

### 1. Wrapper-based fault injection

Wrap an existing `Storage` instance (such as `window.localStorage` or an in-memory `Storage` mock) and inject it into the code under test:

```ts
import { createStorageFaultLab } from "browser-storage-fault-lab";

const lab = createStorageFaultLab({
  faults: [
    {
      storage: "localStorage",
      operation: "setItem",
      key: "user-draft",
      error: "QuotaExceededError",
      trigger: { type: "once" }
    }
  ]
});

const storage = lab.wrap(window.localStorage, "localStorage");

try {
  storage.setItem("user-draft", "Hello");
} catch (error) {
  // DOMException: name === "QuotaExceededError"
  // Note: storage remains untouched on failure
}

// Second call succeeds because trigger is "once"
storage.setItem("user-draft", "Hello");
```

### 2. Native browser API interception

Intercept native `localStorage` and `sessionStorage` calls across your application without changing application code:

```ts
import { createStorageFaultLab } from "browser-storage-fault-lab";

const lab = createStorageFaultLab({
  faults: [
    {
      storage: "localStorage",
      operation: "setItem",
      error: "QuotaExceededError"
    }
  ]
});

lab.install();

try {
  window.localStorage.setItem("user-draft", "Hello"); // throws QuotaExceededError
  window.sessionStorage.setItem("user-draft", "Hello"); // succeeds
} finally {
  lab.uninstall();
}
```

### 3. Event monitoring

Observe fault occurrences while keeping stored values private:

```ts
import { createStorageFaultLab } from "browser-storage-fault-lab";

const lab = createStorageFaultLab({
  maxEvents: 50,
  includeKeys: true, // opt-in; keys are omitted by default
  faults: [
    {
      id: "draft-quota",
      storage: "localStorage",
      operation: "setItem",
      key: "user-draft",
      error: "QuotaExceededError"
    }
  ]
});

const unsubscribe = lab.subscribe((event) => {
  console.log(event.ruleId, event.errorName, event.occurrence);
});

const storage = lab.wrap(window.localStorage, "localStorage");
try {
  storage.setItem("user-draft", "sensitive text");
} catch {
  // Handle failure
}

const events = lab.getEvents();
// `events` is a defensive copy and NEVER contains "sensitive text"

unsubscribe();
lab.dispose();
```

### 4. Playwright integration (`browser-storage-fault-lab/playwright`)

Inject faults before page scripts execute and inspect events across page navigations:

```ts
import { expect, test } from "@playwright/test";
import { installStorageFaults } from "browser-storage-fault-lab/playwright";

test("shows recovery banner when localStorage quota is exceeded", async ({ page }) => {
  const faults = await installStorageFaults(page, {
    faults: [
      {
        id: "quota-test",
        storage: "localStorage",
        operation: "setItem",
        key: "user-draft",
        error: "QuotaExceededError",
        trigger: { type: "once" }
      }
    ]
  });

  await page.goto("http://localhost:3000");

  // Trigger application save flow...
  const events = await faults.getEvents();
  expect(events).toHaveLength(1);
  expect(events[0]?.errorName).toBe("QuotaExceededError");

  await faults.disable();
});
```

---

## Trigger Behavior

Rules are evaluated in declaration order. Each rule tracks its own occurrence counter (incremented only when `(storage, operation, key)` matches while the lab is enabled).

- If a matching rule's trigger evaluates to `false`, evaluation continues to subsequent rules in declaration order.
- If a matching rule's trigger evaluates to `true`, an event is recorded, listeners are notified, and the exception is thrown before executing the underlying storage operation.

| Trigger | Configuration | Behavior |
| --- | --- | --- |
| `always` *(default)* | `{ type: "always" }` | Fails every matching operation |
| `once` | `{ type: "once" }` | Fails only the 1st matching operation |
| `nth` | `{ type: "nth", call: N }` | Fails only on the `N`th matching operation (`N >= 1`) |
| `every` | `{ type: "every", interval: N }` | Fails on every `N`th matching operation (`N, 2N, 3N, ...`, `N >= 1`) |

---

## Simulating Custom Errors & Corrupted Data

Use `CustomStorageError` to simulate non-standard exceptions or deserialization errors in wrappers:

```ts
const lab = createStorageFaultLab({
  faults: [
    {
      storage: "localStorage",
      operation: "getItem",
      key: "session-cache",
      error: {
        name: "SyntaxError",
        message: "Unexpected end of JSON input"
      }
    }
  ]
});
```

To test corrupted stored payloads directly, write malformed strings via `localStorage.setItem("session-cache", "{invalid-json")` alongside fault rules that guard `setItem` or `removeItem` recovery paths.

---

## Public API Reference

### `createStorageFaultLab(options?: StorageFaultLabOptions): StorageFaultLab`

Creates a fault lab controller. Validates all options and rules immediately at initialization.

#### `StorageFaultLabOptions`

| Option | Type | Default | Description |
| --- | --- | --- | --- |
| `faults` | `readonly StorageFaultRule[]` | `[]` | Fault rules evaluated in declaration order |
| `enabled` | `boolean` | `true` | Initial active state |
| `maxEvents` | `number` | `100` | Maximum event history size (`>= 0` integer; `0` disables storage while still notifying subscribers) |
| `includeKeys` | `boolean` | `false` | Opt-in to include `key` on `StorageFaultEvent` (omitted for `clear`) |
| `onFault` | `(event: StorageFaultEvent) => void` | `undefined` | Optional fault callback (isolated against exceptions) |

#### `StorageFaultLab`

- `wrap(storage: Storage, kind: StorageKind): Storage` — Wraps a `Storage` object without mutating globals.
- `install(target?: Window): void` — Patches `Storage.prototype` (`getItem`, `setItem`, `removeItem`, `clear`) on `target` (defaults to `window`). Prevents duplicate/conflicting installations and rolls back partial failures.
- `uninstall(): void` — Restores original `Storage.prototype` property descriptors (safe to call repeatedly).
- `enable(): void` / `disable(): void` — Toggles fault evaluation without uninstalling.
- `reset(): void` — Resets all rule occurrence counters to `0` and clears recorded events.
- `clearEvents(): void` — Clears recorded fault events.
- `getEvents(): readonly StorageFaultEvent[]` — Returns defensive copies of recorded events.
- `subscribe(listener: (event: StorageFaultEvent) => void): () => void` — Subscribes to fault events and returns an idempotent unsubscribe function.
- `dispose(): void` — Uninstalls native interception, removes all subscribers, clears events, resets counters, and disables the lab.

### Playwright Entry (`browser-storage-fault-lab/playwright`)

#### `installStorageFaults(page: Page, options?: PlaywrightFaultOptions): Promise<PlaywrightFaultHandle>`

`PlaywrightFaultOptions` accepts the same options as `StorageFaultLabOptions` except non-serializable `onFault`.

`PlaywrightFaultHandle`:
- `getEvents(): Promise<readonly StorageFaultEvent[]>`
- `clearEvents(): Promise<void>`
- `disable(): Promise<void>`
- `restoreCurrentDocument(): Promise<void>`

---

## Known Limitations & Design Notes

1. **Browser property getter failures (`window.localStorage` / `window.sessionStorage` access)**:
   `lab.install()` intercepts `Storage.prototype` methods (`getItem`, `setItem`, `removeItem`, `clear`). In browsers where accessing the `window.localStorage` or `window.sessionStorage` property getter itself throws `SecurityError` (such as restricted third-party/sandboxed contexts), the error happens before any prototype method is called. Simulating getter-level access failures requires a separate property-getter override on `window` (for example, `Object.defineProperty(window, "localStorage", { configurable: true, get() { throw new DOMException("...", "SecurityError"); } })`).
2. **Named property access on `Storage`**:
   Direct property access such as `localStorage.myKey = "value"` bypasses `getItem`/`setItem` methods and is outside method interception scope.
3. **Playwright `restoreCurrentDocument()` lifecycle**:
   Playwright does not provide an API to unregister a `page.addInitScript()` callback once added to a `Page`. Calling `restoreCurrentDocument()` cleanly restores `Storage.prototype` descriptors in the **current document**, while subsequent navigations on that same `Page` will still execute the initialization script. Use `await handle.disable()` to keep faults disabled across future navigations, or create a new `Page` per test for full isolation.
4. **MVP scope exclusions**:
   IndexedDB, Cache API, Cookies, browser extensions, visual dashboards, CLIs, React hooks, random failure injection, and network mocking are intentionally excluded from `0.1.0-beta.1`.

---

## Development & Verification Commands

```bash
npm run typecheck      # Strict TypeScript check
npm run build          # ESM + .d.ts build via tsdown
npm run test:unit      # Vitest unit & SSR tests
npm run test:e2e       # Playwright tests across Chromium, Firefox, and WebKit
npm run lint:pkg       # publint + @arethetypeswrong/cli (--profile esm-only)
npm run check          # Runs typecheck, build, test:unit, and lint:pkg
npm pack --dry-run     # Inspect npm package tarball contents
```

## License

MIT
