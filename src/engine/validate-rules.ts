import type {
  CustomStorageError,
  FaultTrigger,
  StorageErrorName,
  StorageFaultEvent,
  StorageFaultLabOptions,
  StorageFaultRule,
  StorageKind,
  StorageOperation
} from "../types.js";

export const DEFAULT_MAX_EVENTS = 100;

export interface NormalizedFaultRule {
  readonly id: string;
  readonly storage: StorageKind;
  readonly operation: StorageOperation;
  readonly key: string | undefined;
  readonly error: StorageErrorName | CustomStorageError;
  readonly trigger: FaultTrigger;
}

export interface NormalizedLabOptions {
  readonly faults: readonly NormalizedFaultRule[];
  readonly enabled: boolean;
  readonly maxEvents: number;
  readonly includeKeys: boolean;
  readonly onFault: ((event: StorageFaultEvent) => void) | undefined;
}

const VALID_STORAGE_KINDS: ReadonlySet<string> = new Set<StorageKind>([
  "localStorage",
  "sessionStorage"
]);

const VALID_OPERATIONS: ReadonlySet<string> = new Set<StorageOperation>([
  "getItem",
  "setItem",
  "removeItem",
  "clear"
]);

const VALID_ERROR_NAMES: ReadonlySet<string> = new Set<StorageErrorName>([
  "QuotaExceededError",
  "SecurityError",
  "InvalidStateError",
  "UnknownError"
]);

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * Validates that a runtime value is a supported {@link StorageKind}.
 */
export function assertValidStorageKind(
  kind: unknown,
  context = "storage"
): asserts kind is StorageKind {
  if (typeof kind !== "string" || !VALID_STORAGE_KINDS.has(kind)) {
    throw new TypeError(
      `Invalid ${context}: expected "localStorage" or "sessionStorage", received ${String(kind)}.`
    );
  }
}

function validateErrorSpec(
  error: unknown,
  ruleLabel: string
): StorageErrorName | CustomStorageError {
  if (typeof error === "string") {
    if (!VALID_ERROR_NAMES.has(error)) {
      throw new TypeError(
        `Invalid error in ${ruleLabel}: unknown built-in error name "${error}".`
      );
    }
    return error as StorageErrorName;
  }

  if (isPlainRecord(error)) {
    const { name, message } = error;
    if (typeof name !== "string" || name.trim().length === 0) {
      throw new TypeError(
        `Invalid custom error in ${ruleLabel}: "name" must be a non-empty string.`
      );
    }
    if (typeof message !== "string") {
      throw new TypeError(
        `Invalid custom error in ${ruleLabel}: "message" must be a string.`
      );
    }
    return { name, message };
  }

  throw new TypeError(
    `Invalid error in ${ruleLabel}: expected a StorageErrorName string or { name, message } object.`
  );
}

function validateTriggerSpec(
  trigger: unknown,
  ruleLabel: string
): FaultTrigger {
  if (trigger === undefined) {
    return { type: "always" };
  }

  if (!isPlainRecord(trigger)) {
    throw new TypeError(
      `Invalid trigger in ${ruleLabel}: expected a trigger configuration object.`
    );
  }

  const triggerType = trigger.type;
  switch (triggerType) {
    case "always":
      return { type: "always" };
    case "once":
      return { type: "once" };
    case "nth": {
      const call = trigger.call;
      if (typeof call !== "number" || !Number.isInteger(call) || call < 1) {
        throw new RangeError(
          `Invalid "nth" trigger in ${ruleLabel}: "call" must be a positive integer (>= 1).`
        );
      }
      return { type: "nth", call };
    }
    case "every": {
      const interval = trigger.interval;
      if (
        typeof interval !== "number" ||
        !Number.isInteger(interval) ||
        interval < 1
      ) {
        throw new RangeError(
          `Invalid "every" trigger in ${ruleLabel}: "interval" must be a positive integer (>= 1).`
        );
      }
      return { type: "every", interval };
    }
    default:
      throw new TypeError(
        `Invalid trigger type in ${ruleLabel}: expected "always", "once", "nth", or "every".`
      );
  }
}

function validateSingleRule(
  rawRule: unknown,
  index: number,
  assignedId: string
): NormalizedFaultRule {
  const ruleLabel = `faults[${index}]`;
  if (!isPlainRecord(rawRule)) {
    throw new TypeError(`Invalid ${ruleLabel}: expected a rule object.`);
  }

  const storage = rawRule.storage;
  assertValidStorageKind(storage, `${ruleLabel}.storage`);

  const operation = rawRule.operation;
  if (typeof operation !== "string" || !VALID_OPERATIONS.has(operation)) {
    throw new TypeError(
      `Invalid ${ruleLabel}.operation: expected "getItem", "setItem", "removeItem", or "clear".`
    );
  }

  const key = rawRule.key;
  if (operation === "clear") {
    if (key !== undefined) {
      throw new TypeError(
        `Invalid ${ruleLabel}.key: "clear" fault rules cannot specify a key.`
      );
    }
  } else if (key !== undefined && typeof key !== "string") {
    throw new TypeError(
      `Invalid ${ruleLabel}.key: expected a string when provided.`
    );
  }

  const error = validateErrorSpec(rawRule.error, ruleLabel);
  const trigger = validateTriggerSpec(rawRule.trigger, ruleLabel);

  return {
    id: assignedId,
    storage,
    operation: operation as StorageOperation,
    key: operation === "clear" ? undefined : key,
    error,
    trigger
  };
}

/**
 * Validates and normalizes {@link StorageFaultLabOptions}, defensively cloning
 * mutable inputs and guaranteeing deterministic, unique rule identifiers.
 */
export function validateLabOptions(
  options?: StorageFaultLabOptions
): NormalizedLabOptions {
  if (
    options !== undefined &&
    (typeof options !== "object" || options === null || Array.isArray(options))
  ) {
    throw new TypeError(
      "Invalid StorageFaultLab options: expected an options object when provided."
    );
  }

  const opts: StorageFaultLabOptions = options ?? {};

  const enabled = opts.enabled ?? true;
  if (typeof enabled !== "boolean") {
    throw new TypeError(
      'Invalid option "enabled": expected a boolean when provided.'
    );
  }

  const includeKeys = opts.includeKeys ?? false;
  if (typeof includeKeys !== "boolean") {
    throw new TypeError(
      'Invalid option "includeKeys": expected a boolean when provided.'
    );
  }

  const maxEvents = opts.maxEvents ?? DEFAULT_MAX_EVENTS;
  if (
    typeof maxEvents !== "number" ||
    !Number.isInteger(maxEvents) ||
    maxEvents < 0
  ) {
    throw new RangeError(
      'Invalid option "maxEvents": expected a non-negative integer (>= 0).'
    );
  }

  const onFault = opts.onFault;
  if (onFault !== undefined && typeof onFault !== "function") {
    throw new TypeError(
      'Invalid option "onFault": expected a function when provided.'
    );
  }

  const rawFaults: readonly StorageFaultRule[] = opts.faults ?? [];
  if (!Array.isArray(rawFaults)) {
    throw new TypeError(
      'Invalid option "faults": expected an array of fault rules.'
    );
  }

  const usedIds = new Set<string>();
  const explicitIds = new Map<number, string>();

  for (let i = 0; i < rawFaults.length; i += 1) {
    const rawRule = rawFaults[i];
    if (!isPlainRecord(rawRule)) {
      throw new TypeError(`Invalid faults[${i}]: expected a rule object.`);
    }
    if (rawRule.id !== undefined) {
      if (typeof rawRule.id !== "string" || rawRule.id.trim().length === 0) {
        throw new TypeError(
          `Invalid faults[${i}].id: expected a non-empty string when provided.`
        );
      }
      if (usedIds.has(rawRule.id)) {
        throw new Error(
          `Duplicate fault rule id "${rawRule.id}" at faults[${i}]. Rule ids must be unique.`
        );
      }
      usedIds.add(rawRule.id);
      explicitIds.set(i, rawRule.id);
    }
  }

  const normalizedFaults: NormalizedFaultRule[] = [];
  let autoCounter = 1;

  for (let i = 0; i < rawFaults.length; i += 1) {
    let ruleId = explicitIds.get(i);
    if (ruleId === undefined) {
      let candidate = `rule-${autoCounter}`;
      while (usedIds.has(candidate)) {
        autoCounter += 1;
        candidate = `rule-${autoCounter}`;
      }
      usedIds.add(candidate);
      autoCounter += 1;
      ruleId = candidate;
    }

    normalizedFaults.push(validateSingleRule(rawFaults[i], i, ruleId));
  }

  return {
    faults: normalizedFaults,
    enabled,
    maxEvents,
    includeKeys,
    onFault
  };
}
