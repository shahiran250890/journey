import { describe, expect, it } from 'vitest';
import { multiplierLabel, percent, sheetExtras, speedLabel } from './sheetStats.ts';

describe('character sheet extras', () => {
  it('caps crit chance at 100% and adds crit damage, lifesteal, and move speed', () => {
    const extras = sheetExtras({
      baseCritChance: 0.9,
      critChanceBonus: 0.55,
      critMultiplier: 1.5,
      critMultiplierBonus: 0.25,
      lifesteal: 0.12,
      healOnKillBonus: 8,
      moveSpeedMultiplier: 1.12,
    });
    expect(extras.critChance).toBe(1);
    expect(percent(extras.critChance)).toBe('100%');
    expect(multiplierLabel(extras.critDamage)).toBe('x1.75');
    expect(percent(extras.lifesteal)).toBe('12%');
    expect(extras.healOnKillBonus).toBe(8);
    expect(speedLabel(extras.moveSpeed)).toBe('+12%');
    expect(speedLabel(1)).toBe('normal');
    expect(speedLabel(0.5)).toBe('-50%');
    expect(percent(0.044)).toBe('4.4%');
  });
});
