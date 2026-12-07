import { createStorageFaultLab } from "browser-storage-fault-lab";

export interface DraftSaveResult {
  saved: boolean;
  reason?: string;
}

/**
 * Pure vanilla TypeScript storage service accepting an injected `Storage`
 * instance so fault scenarios can be exercised deterministically.
 */
export function saveDraft(
  storage: Storage,
  draftId: string,
  content: string
): DraftSaveResult {
  try {
    storage.setItem(`draft:${draftId}`, content);
    return { saved: true };
  } catch (error) {
    if (error instanceof Error) {
      return { saved: false, reason: error.name };
    }
    return { saved: false, reason: "UnknownFailure" };
  }
}

export function runVanillaExample(backingStorage: Storage): void {
  const lab = createStorageFaultLab({
    includeKeys: true,
    faults: [
      {
        id: "draft-quota-once",
        storage: "localStorage",
        operation: "setItem",
        key: "draft:welcome",
        error: "QuotaExceededError",
        trigger: { type: "once" }
      }
    ]
  });

  const unsubscribe = lab.subscribe((event) => {
    console.info("[fault]", event.ruleId, event.errorName, event.key);
  });

  const wrappedStorage = lab.wrap(backingStorage, "localStorage");

  const firstAttempt = saveDraft(wrappedStorage, "welcome", "Hello world");
  // { saved: false, reason: "QuotaExceededError" }

  const retryAttempt = saveDraft(wrappedStorage, "welcome", "Hello world");
  // { saved: true }

  console.log({ firstAttempt, retryAttempt, events: lab.getEvents() });

  unsubscribe();
  lab.dispose();
}
