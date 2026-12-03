/** True when `tick` has reached the tick stored by armCooldown. */
export function cooldownReady(readyAt: number, tick: number): boolean {
  return tick >= readyAt;
}

/** The next tick an action taken on `tick` may be used again. */
export function armCooldown(tick: number, cooldownTicks: number): number {
  if (!Number.isFinite(cooldownTicks) || cooldownTicks < 0) {
    throw new Error('cooldown must not be negative');
  }
  return tick + cooldownTicks;
}
