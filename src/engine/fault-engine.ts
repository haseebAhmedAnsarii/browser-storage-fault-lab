import type { StorageFaultEvent } from "../types.js";
import { EventRecorder, type FaultEventListener } from "../internal/event-recorder.js";
import { createStorageError, resolveErrorSpec } from "./create-error.js";
import { matchesRule, type StorageOperationContext } from "./match-rule.js";
import { shouldTrigger } from "./trigger.js";
import type { NormalizedFaultRule, NormalizedLabOptions } from "./validate-rules.js";

/**
 * Centralized fault evaluation engine shared by the Storage wrapper
 * and native prototype interception adapters.
 */
export class FaultEngine {
  private readonly rules: readonly NormalizedFaultRule[];
  private readonly counters: number[];
  private readonly includeKeys: boolean;
  private readonly recorder: EventRecorder;
  private enabled: boolean;

  constructor(options: NormalizedLabOptions) {
    this.rules = options.faults;
    this.counters = new Array<number>(options.faults.length).fill(0);
    this.enabled = options.enabled;
    this.includeKeys = options.includeKeys;
    this.recorder = new EventRecorder(options.maxEvents, options.onFault);
  }

  /**
   * Evaluates rules in declaration order before a storage operation executes.
   * Throws the matching rule's generated exception if a rule triggers.
   */
  beforeOperation(context: StorageOperationContext): void {
    if (!this.enabled) {
      return;
    }

    for (let i = 0; i < this.rules.length; i += 1) {
      const rule = this.rules[i];
      if (rule === undefined || !matchesRule(rule, context)) {
        continue;
      }

      const occurrence = (this.counters[i] ?? 0) + 1;
      this.counters[i] = occurrence;

      if (!shouldTrigger(rule.trigger, occurrence)) {
        continue;
      }

      const { name, message } = resolveErrorSpec(rule.error);
      const error = createStorageError(rule.error);

      const event: StorageFaultEvent =
        this.includeKeys &&
        context.operation !== "clear" &&
        context.key !== undefined
          ? {
              ruleId: rule.id,
              storage: context.storage,
              operation: context.operation,
              key: context.key,
              errorName: name,
              message,
              occurrence,
              timestamp: Date.now()
            }
          : {
              ruleId: rule.id,
              storage: context.storage,
              operation: context.operation,
              errorName: name,
              message,
              occurrence,
              timestamp: Date.now()
            };

      this.recorder.record(event);
      throw error;
    }
  }

  enable(): void {
    this.enabled = true;
  }

  disable(): void {
    this.enabled = false;
  }

  isEnabled(): boolean {
    return this.enabled;
  }

  reset(): void {
    this.counters.fill(0);
    this.recorder.clearEvents();
  }

  clearEvents(): void {
    this.recorder.clearEvents();
  }

  getEvents(): readonly StorageFaultEvent[] {
    return this.recorder.getEvents();
  }

  subscribe(listener: FaultEventListener): () => void {
    return this.recorder.subscribe(listener);
  }

  dispose(): void {
    this.enabled = false;
    this.counters.fill(0);
    this.recorder.dispose();
  }
}
