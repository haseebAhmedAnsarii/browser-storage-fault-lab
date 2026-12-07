import type { CustomStorageError, StorageErrorName } from "../types.js";

const DEFAULT_ERROR_MESSAGES: Readonly<Record<StorageErrorName, string>> = {
  QuotaExceededError: "Storage quota has been exceeded.",
  SecurityError: "Access to storage was denied due to a security policy.",
  InvalidStateError: "Storage is in an invalid state for this operation.",
  UnknownError: "An unknown storage error occurred."
};

export interface ResolvedErrorSpec {
  readonly name: string;
  readonly message: string;
}

/**
 * Resolves a rule's error specification into a concrete error name and message
 * without embedding storage keys or values.
 */
export function resolveErrorSpec(
  error: StorageErrorName | CustomStorageError
): ResolvedErrorSpec {
  if (typeof error === "string") {
    return {
      name: error,
      message: DEFAULT_ERROR_MESSAGES[error]
    };
  }

  return {
    name: error.name,
    message: error.message
  };
}

/**
 * Creates a browser-compatible storage exception, preferring `DOMException`
 * when available and preserving the intended error name and message.
 */
export function createStorageError(
  error: StorageErrorName | CustomStorageError
): Error {
  const { name, message } = resolveErrorSpec(error);

  if (typeof globalThis.DOMException === "function") {
    try {
      const domError = new globalThis.DOMException(message, name);
      if (domError.name === name && domError.message === message) {
        return domError;
      }
    } catch {
      // Fall back to Error when a host environment restricts DOMException construction.
    }
  }

  const fallbackError = new Error(message);
  fallbackError.name = name;
  return fallbackError;
}
