import { describe, expect, it } from 'vitest';
import { loadShippedContent } from '../content/shipped.ts';
import { critChanceFor, defenceFor, healOnKill, maxHpFor, mitigate, rollStrike } from './damage.ts';

describe('damage', () => {
  it('scales a basic hit from its stat and keeps a minimum after defence', () => {
    const strike = rollStrike({
      baseDamage: 6,
      statValue: 10,
      statScale: 0.8,
      critChance: 0,
      critMultiplier: 1.5,
      roll: 0.5,
    });
    expect(strike).toEqual({ scaled: 14, crit: false });
    expect(mitigate(strike.scaled, 4, 1)).toBe(10);
    expect(mitigate(1, 100, 1)).toBe(1);
  });

  it('crits when the roll is below the chance', () => {
    const crit = rollStrike({
      baseDamage: 6,
      statValue: 10,
      statScale: 0.8,
      critChance: 0.5,
      critMultiplier: 1.5,
      roll: 0.49,
    });
    expect(crit.crit).toBe(true);
    expect(mitigate(crit.scaled, 0, 1)).toBe(21);
    const normal = rollStrike({
      baseDamage: 6,
      statValue: 10,
      statScale: 0.8,
      critChance: 0.5,
      critMultiplier: 1.5,
      roll: 0.5,
    });
    expect(normal.crit).toBe(false);
  });

  it('rejects a roll outside [0, 1)', () => {
    expect(() =>
      rollStrike({
        baseDamage: 1,
        statValue: 0,
        statScale: 1,
        critChance: 0,
        critMultiplier: 1,
        roll: 1,
      }),
    ).toThrow(/roll/);
  });

  it('caps heal-on-kill at max HP', () => {
    expect(healOnKill(50, 120, 14)).toBe(64);
    expect(healOnKill(110, 120, 14)).toBe(120);
    expect(healOnKill(120, 120, 14)).toBe(120);
    expect(() => healOnKill(1, 10, -1)).toThrow(/heal/);
  });

  it('matches the proposed starting-stat totals', () => {
    const content = loadShippedContent();
    const combat = content.combat;
    expect(combat.status).toBe('proposed');
    expect(content.monsters.status).toBe('proposed');
    expect(maxHpFor(combat.player.maxHpBase, combat.player.maxHpPerVit, 10)).toBe(120);
    expect(defenceFor(combat.player.defencePerVit, 10)).toBe(4);
    expect(critChanceFor(combat.critChancePerLuk, 10)).toBeCloseTo(0.04);
    expect(combat.player.healOnKill).toBe(14);
    const melee = mitigate(
      rollStrike({
        baseDamage: combat.attacks.melee.baseDamage,
        statValue: 10,
        statScale: combat.attacks.melee.statScale,
        critChance: 0,
        critMultiplier: combat.critMultiplier,
        roll: 0.5,
      }).scaled,
      0,
      combat.minDamage,
    );
    const ranged = mitigate(
      rollStrike({
        baseDamage: combat.attacks.ranged.baseDamage,
        statValue: 10,
        statScale: combat.attacks.ranged.statScale,
        critChance: 0,
        critMultiplier: combat.critMultiplier,
        roll: 0.5,
      }).scaled,
      0,
      combat.minDamage,
    );
    const magic = mitigate(
      rollStrike({
        baseDamage: combat.attacks.magic.baseDamage,
        statValue: 10,
        statScale: combat.attacks.magic.statScale,
        critChance: 0,
        critMultiplier: combat.critMultiplier,
        roll: 0.5,
      }).scaled,
      0,
      combat.minDamage,
    );
    expect(melee).toBe(14);
    expect(ranged).toBe(10);
    expect(magic).toBe(15);
    expect(content.monsters.attackWindupTicks).toBe(6);
    expect(content.monsters.types.map((monster) => monster.id)).toEqual([
      'wolf',
      'boar',
      'bandit',
      'slime',
    ]);
  });
});
