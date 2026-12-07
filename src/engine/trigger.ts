import type { FaultTrigger } from "../types.js";

/**
 * Evaluates whether a rule should trigger on its Nth matching occurrence (1-based).
 */
export function shouldTrigger(
  trigger: FaultTrigger,
  occurrence: number
): boolean {
  if (occurrence < 1) {
    return false;
  }

  switch (trigger.type) {
    case "always":
      return true;
    case "once":
      return occurrence === 1;
    case "nth":
      return occurrence === trigger.call;
    case "every":
      return occurrence % trigger.interval === 0;
  }
}
