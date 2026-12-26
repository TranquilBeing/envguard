import type { DiffChange, DiffOptions, DiffResult } from "./types.js";
import { isSensitiveKey, maskValue } from "./validator.js";

/**
 * Compare two environment maps and detect missing or modified keys.
 * Sensitive values are masked unless `options.reveal` is true.
 */
export function diffEnv(
  left: Record<string, string>,
  right: Record<string, string>,
  options: DiffOptions = {}
): DiffResult {
  const reveal = options.reveal ?? false;
  const allKeys = Array.from(new Set([...Object.keys(left), ...Object.keys(right)])).sort();

  const onlyInLeft: string[] = [];
  const onlyInRight: string[] = [];
  const changed: DiffChange[] = [];
  const unchanged: string[] = [];

  for (const key of allKeys) {
    const inLeft = Object.prototype.hasOwnProperty.call(left, key);
    const inRight = Object.prototype.hasOwnProperty.call(right, key);

    if (inLeft && !inRight) {
      onlyInLeft.push(key);
      continue;
    }

    if (!inLeft && inRight) {
      onlyInRight.push(key);
      continue;
    }

    const leftVal = left[key] ?? "";
    const rightVal = right[key] ?? "";

    if (leftVal === rightVal) {
      unchanged.push(key);
    } else {
      const shouldMask = !reveal && isSensitiveKey(key);
      changed.push({
        key,
        left: shouldMask ? maskValue(leftVal) : leftVal,
        right: shouldMask ? maskValue(rightVal) : rightVal,
        masked: shouldMask,
      });
    }
  }

  return {
    onlyInLeft,
    onlyInRight,
    changed,
    unchanged,
    equal: onlyInLeft.length === 0 && onlyInRight.length === 0 && changed.length === 0,
  };
}
