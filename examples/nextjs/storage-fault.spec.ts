import { expect, test } from "@playwright/test";
import { installStorageFaults } from "browser-storage-fault-lab/playwright";

/**
 * Example Playwright E2E spec for a Next.js route that persists preferences to
 * `localStorage` on the client while rendering cleanly during SSR.
 */
test("handles localStorage SecurityError gracefully on Next.js route", async ({
  page
}) => {
  const faults = await installStorageFaults(page, {
    faults: [
      {
        id: "nextjs-pref-security",
        storage: "localStorage",
        operation: "setItem",
        key: "theme-preference",
        error: "SecurityError"
      }
    ]
  });

  await page.goto("http://localhost:3000/settings");
  await page.getByRole("button", { name: "Save theme" }).click();
  await expect(page.getByRole("alert")).toContainText(
    "Could not persist preference"
  );

  const events = await faults.getEvents();
  expect(events).toHaveLength(1);
  expect(events[0]?.errorName).toBe("SecurityError");

  await faults.disable();
});
