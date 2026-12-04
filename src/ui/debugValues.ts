/** The loot session accepts drop-rate multipliers from 0 to 1000. */
export const DROP_RATE_MIN = 0;
export const DROP_RATE_MAX = 1000;

/**
 * Parses the debug drop-rate field. Out-of-range numbers are clamped into
 * 0 to 1000 with a note; text that is not a number is refused.
 */
export function parseDropRate(text: string): { value: number; note: string } | { error: string } {
  const trimmed = text.trim();
  const parsed = trimmed === '' ? Number.NaN : Number(trimmed);
  if (!Number.isFinite(parsed)) {
    return { error: `Drop rate must be a number from ${DROP_RATE_MIN} to ${DROP_RATE_MAX}` };
  }
  const value = Math.min(DROP_RATE_MAX, Math.max(DROP_RATE_MIN, parsed));
  if (value !== parsed) {
    return {
      value,
      note: `Drop rate x${value} (clamped, allowed ${DROP_RATE_MIN} to ${DROP_RATE_MAX})`,
    };
  }
  return { value, note: `Drop rate x${value}` };
}
