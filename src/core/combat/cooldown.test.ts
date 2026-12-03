import { describe, expect, it } from 'vitest';
import { armCooldown, cooldownReady } from './cooldown.ts';

describe('cooldowns', () => {
  it('arms from the tick the action resolved and is ready on that later tick', () => {
    expect(armCooldown(1, 10)).toBe(11);
    expect(cooldownReady(11, 10)).toBe(false);
    expect(cooldownReady(11, 11)).toBe(true);
    expect(cooldownReady(0, 1)).toBe(true);
  });

  it('rejects a negative cooldown', () => {
    expect(() => armCooldown(1, -1)).toThrow(/cooldown/);
  });
});
