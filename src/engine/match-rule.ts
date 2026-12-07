import type { StorageKind, StorageOperation } from "../types.js";
import type { NormalizedFaultRule } from "./validate-rules.js";

/**
 * Runtime metadata describing a Web Storage operation under evaluation.
 */
export interface StorageOperationContext {
  readonly storage: StorageKind;
  readonly operation: StorageOperation;
  readonly key?: string;
}

/**
 * Determines whether a normalized fault rule applies to the current operation.
 *
 * Key matching is exact when a rule defines `key`. Rules for `clear` never
 * filter by key.
 */
export function matchesRule(
  rule: NormalizedFaultRule,
  context: StorageOperationContext
): boolean {
  if (rule.storage !== context.storage) {
    return false;
  }

  if (rule.operation !== context.operation) {
    return false;
  }

  if (rule.operation === "clear") {
    return true;
  }

  if (rule.key !== undefined && rule.key !== context.key) {
    return false;
  }

  return true;
}
