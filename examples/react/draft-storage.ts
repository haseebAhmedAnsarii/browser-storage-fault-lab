/**
 * Example React integration showing how to test storage failure recovery
 * without any runtime React dependency in `browser-storage-fault-lab`.
 */
import { createStorageFaultLab } from "browser-storage-fault-lab";

export interface DraftPersistenceState {
  value: string;
  errorMessage: string | null;
}

export function persistReactDraft(
  key: string,
  nextValue: string
): DraftPersistenceState {
  try {
    window.localStorage.setItem(key, nextValue);
    return { value: nextValue, errorMessage: null };
  } catch (error) {
    const name = error instanceof Error ? error.name : "StorageError";
    return {
      value: nextValue,
      errorMessage:
        name === "QuotaExceededError"
          ? "Browser storage is full. Please export or clear old drafts."
          : `Unable to save draft (${name}).`
    };
  }
}

/**
 * Example Vitest + Testing Library setup helper for React components.
 */
export function setupQuotaFailureForReactTest(): () => void {
  const lab = createStorageFaultLab({
    faults: [
      {
        id: "react-draft-quota",
        storage: "localStorage",
        operation: "setItem",
        key: "editor-draft",
        error: "QuotaExceededError"
      }
    ]
  });

  lab.install();
  return () => {
    lab.dispose();
  };
}
