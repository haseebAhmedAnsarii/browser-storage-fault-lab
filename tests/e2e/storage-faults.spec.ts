import http from "node:http";
import type { AddressInfo } from "node:net";
import { expect, test } from "@playwright/test";
import { installStorageFaults } from "../../dist/playwright/index.js";

let server: http.Server;
let baseUrl: string;

test.beforeAll(async () => {
  server = http.createServer((req, res) => {
    const urlPath = req.url ?? "/";

    if (urlPath === "/boot-script") {
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
      res.end(`<!doctype html>
        <html>
          <head>
            <script>
              window.__bootOutcome = (function () {
                try {
                  window.localStorage.setItem("boot-config", "init-value");
                  return { ok: true };
                } catch (err) {
                  return {
                    ok: false,
                    name: err && err.name,
                    message: err && err.message,
                    isDOMException: err instanceof DOMException
                  };
                }
              })();
            </script>
          </head>
          <body><h1>Boot</h1></body>
        </html>`);
      return;
    }

    if (urlPath === "/step-1" || urlPath === "/step-2") {
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
      res.end(`<!doctype html>
        <html>
          <body>
            <h1>${urlPath}</h1>
            <script>
              window.__stepResult = (function () {
                try {
                  window.localStorage.setItem("step-key", "${urlPath}-secret-value");
                  return "ok";
                } catch (err) {
                  return err && err.name ? err.name : "error";
                }
              })();
            </script>
          </body>
        </html>`);
      return;
    }

    // Default "/" — interactive draft editor app with retry recovery
    res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
    res.end(`<!doctype html>
      <html>
        <body>
          <textarea id="draft-input">Initial draft</textarea>
          <button id="save-btn" type="button">Save Draft</button>
          <div id="status" role="status">idle</div>
          <script>
            const input = document.getElementById("draft-input");
            const saveBtn = document.getElementById("save-btn");
            const status = document.getElementById("status");

            saveBtn.addEventListener("click", () => {
              try {
                window.localStorage.setItem("user-draft", input.value);
                status.textContent = "saved";
              } catch (err) {
                status.textContent = "error:" + (err && err.name ? err.name : "unknown");
              }
            });
          </script>
        </body>
      </html>`);
  });

  await new Promise<void>((resolve) => {
    server.listen(0, "127.0.0.1", () => resolve());
  });
  const address = server.address() as AddressInfo;
  baseUrl = `http://127.0.0.1:${address.port}`;
});

test.afterAll(async () => {
  await new Promise<void>((resolve, reject) => {
    server.close((err) => {
      if (err) {
        reject(err);
      } else {
        resolve();
      }
    });
  });
});

test("injects faults before inline application scripts execute", async ({
  page
}) => {
  const faults = await installStorageFaults(page, {
    faults: [
      {
        id: "boot-quota",
        storage: "localStorage",
        operation: "setItem",
        key: "boot-config",
        error: "QuotaExceededError"
      }
    ]
  });

  await page.goto(`${baseUrl}/boot-script`);

  const outcome = await page.evaluate(
    () =>
      (
        window as unknown as {
          __bootOutcome: {
            ok: boolean;
            name?: string;
            isDOMException?: boolean;
          };
        }
      ).__bootOutcome
  );

  expect(outcome.ok).toBe(false);
  expect(outcome.name).toBe("QuotaExceededError");
  expect(outcome.isDOMException).toBe(true);

  const storedValue = await page.evaluate(() =>
    window.localStorage.getItem("boot-config")
  );
  expect(storedValue).toBeNull();

  const events = await faults.getEvents();
  expect(events).toHaveLength(1);
  expect(events[0]?.ruleId).toBe("boot-quota");
  expect("key" in events[0]!).toBe(false);
});

test("distinguishes localStorage and sessionStorage, handles invalid receivers, and restores current document", async ({
  page
}) => {
  const faults = await installStorageFaults(page, {
    includeKeys: true,
    faults: [
      {
        id: "local-remove-security",
        storage: "localStorage",
        operation: "removeItem",
        key: "protected-key",
        error: "SecurityError"
      },
      {
        id: "session-clear-invalid",
        storage: "sessionStorage",
        operation: "clear",
        error: "InvalidStateError"
      }
    ]
  });

  await page.goto(baseUrl);

  const results = await page.evaluate(() => {
    window.localStorage.setItem("protected-key", "must-stay");
    window.sessionStorage.setItem("protected-key", "session-ok");

    let localRemoveErr: string | null = null;
    try {
      window.localStorage.removeItem("protected-key");
    } catch (err) {
      localRemoveErr = (err as Error).name;
    }

    // sessionStorage.removeItem must succeed
    window.sessionStorage.removeItem("protected-key");

    // sessionStorage.clear must fail while leaving items intact
    window.sessionStorage.setItem("keep-session", "yes");
    let sessionClearErr: string | null = null;
    try {
      window.sessionStorage.clear();
    } catch (err) {
      sessionClearErr = (err as Error).name;
    }

    // Incorrect receiver must trigger native TypeError, not a fault event
    let invalidReceiverTypeError = false;
    try {
      window.Storage.prototype.removeItem.call({}, "protected-key");
    } catch (err) {
      invalidReceiverTypeError = err instanceof TypeError;
    }

    return {
      localRemoveErr,
      localValueAfterFailedRemove: window.localStorage.getItem("protected-key"),
      sessionRemovedAfterOk: window.sessionStorage.getItem("protected-key"),
      sessionClearErr,
      sessionValueAfterFailedClear: window.sessionStorage.getItem("keep-session"),
      invalidReceiverTypeError
    };
  });

  expect(results.localRemoveErr).toBe("SecurityError");
  expect(results.localValueAfterFailedRemove).toBe("must-stay");
  expect(results.sessionRemovedAfterOk).toBeNull();
  expect(results.sessionClearErr).toBe("InvalidStateError");
  expect(results.sessionValueAfterFailedClear).toBe("yes");
  expect(results.invalidReceiverTypeError).toBe(true);

  const events = await faults.getEvents();
  expect(events).toHaveLength(2);
  expect(events[0]?.key).toBe("protected-key");
  expect("key" in events[1]!).toBe(false);

  // Restore current document and verify native behavior returns immediately.
  await faults.restoreCurrentDocument();

  const afterRestore = await page.evaluate(() => {
    window.localStorage.removeItem("protected-key");
    window.sessionStorage.clear();
    return {
      localAfterRemove: window.localStorage.getItem("protected-key"),
      sessionLengthAfterClear: window.sessionStorage.length
    };
  });

  expect(afterRestore.localAfterRemove).toBeNull();
  expect(afterRestore.sessionLengthAfterClear).toBe(0);
});

test("supports repeated page navigation, clearEvents(), and persistent disable()", async ({
  page
}) => {
  const faults = await installStorageFaults(page, {
    includeKeys: true,
    faults: [
      {
        id: "nav-quota",
        storage: "localStorage",
        operation: "setItem",
        key: "step-key",
        error: "QuotaExceededError"
      }
    ]
  });

  await page.goto(`${baseUrl}/step-1`);
  const step1Result = await page.evaluate(
    () => (window as unknown as { __stepResult: string }).__stepResult
  );
  expect(step1Result).toBe("QuotaExceededError");

  await page.goto(`${baseUrl}/step-2`);
  const step2Result = await page.evaluate(
    () => (window as unknown as { __stepResult: string }).__stepResult
  );
  expect(step2Result).toBe("QuotaExceededError");

  const eventsAcrossNavs = await faults.getEvents();
  expect(eventsAcrossNavs).toHaveLength(2);
  expect(JSON.stringify(eventsAcrossNavs)).not.toContain("secret-value");

  await faults.clearEvents();
  expect(await faults.getEvents()).toEqual([]);

  await faults.disable();
  await page.goto(`${baseUrl}/step-1`);
  const step1AfterDisable = await page.evaluate(
    () => (window as unknown as { __stepResult: string }).__stepResult
  );
  expect(step1AfterDisable).toBe("ok");
  expect(await faults.getEvents()).toEqual([]);
});

test("verifies application error recovery and cross-page isolation", async ({
  browser
}) => {
  const contextA = await browser.newContext();
  const contextB = await browser.newContext();

  try {
    const pageA = await contextA.newPage();
    const pageB = await contextB.newPage();

    const faults = await installStorageFaults(pageA, {
      faults: [
        {
          id: "draft-once",
          storage: "localStorage",
          operation: "setItem",
          key: "user-draft",
          error: "QuotaExceededError",
          trigger: { type: "once" }
        }
      ]
    });

    await pageA.goto(baseUrl);
    await pageB.goto(baseUrl);

    // Seed an existing draft in pageA via an unaffected key, then attempt save.
    await pageA.fill("#draft-input", "Top secret draft body");
    await pageA.click("#save-btn");
    await expect(pageA.locator("#status")).toHaveText("error:QuotaExceededError");

    // Failed setItem must leave localStorage without the failed entry.
    expect(
      await pageA.evaluate(() => window.localStorage.getItem("user-draft"))
    ).toBeNull();

    // Retry succeeds because trigger was "once".
    await pageA.click("#save-btn");
    await expect(pageA.locator("#status")).toHaveText("saved");
    expect(
      await pageA.evaluate(() => window.localStorage.getItem("user-draft"))
    ).toBe("Top secret draft body");

    const events = await faults.getEvents();
    expect(events).toHaveLength(1);
    expect(JSON.stringify(events)).not.toContain("Top secret draft body");

    // Page B remains completely isolated from faults installed on Page A.
    await pageB.fill("#draft-input", "Page B draft");
    await pageB.click("#save-btn");
    await expect(pageB.locator("#status")).toHaveText("saved");
  } finally {
    await contextA.close();
    await contextB.close();
  }
});

test("supports custom errors, nth/every triggers, and documents restoreCurrentDocument navigation behavior", async ({
  page
}) => {
  const faults = await installStorageFaults(page, {
    includeKeys: true,
    faults: [
      {
        id: "custom-nth-2",
        storage: "sessionStorage",
        operation: "setItem",
        key: "token",
        error: {
          name: "CustomPolicyError",
          message: "Session storage write blocked on second call"
        },
        trigger: { type: "nth", call: 2 }
      }
    ]
  });

  await page.goto(baseUrl);

  const probe = await page.evaluate(() => {
    window.sessionStorage.setItem("token", "first");
    let secondError: { name: string; message: string; isDom: boolean } | null =
      null;
    try {
      window.sessionStorage.setItem("token", "second");
    } catch (err) {
      secondError = {
        name: (err as Error).name,
        message: (err as Error).message,
        isDom: err instanceof DOMException
      };
    }
    window.sessionStorage.setItem("token", "third");
    return {
      secondError,
      storedValue: window.sessionStorage.getItem("token")
    };
  });

  expect(probe.secondError).toEqual({
    name: "CustomPolicyError",
    message: "Session storage write blocked on second call",
    isDom: true
  });
  expect(probe.storedValue).toBe("third");

  // Restoring current document restores prototype for current document only;
  // navigating re-runs the registered addInitScript.
  await faults.restoreCurrentDocument();
  await faults.clearEvents();

  await page.goto(baseUrl);
  const afterNav = await page.evaluate(() => {
    window.sessionStorage.setItem("token", "nav-1");
    try {
      window.sessionStorage.setItem("token", "nav-2");
      return "no-error";
    } catch (err) {
      return (err as Error).name;
    }
  });
  expect(afterNav).toBe("CustomPolicyError");
  expect(await faults.getEvents()).toHaveLength(1);
});
