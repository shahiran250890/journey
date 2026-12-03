import { describe, expect, it } from 'vitest';
import { loadShippedContent } from './content/shipped.ts';
import {
  applyLevelUp,
  classIdsMeetingThresholds,
  confirmAllocation,
  derivedCombat,
  progressAtLevel,
  stepPending,
  xpIntoLevel,
  xpMultiplierForLevel,
  xpToNextLevel,
  xpToReachLevel,
  zeroStats,
  type Stats,
} from './progression.ts';

const STARTING: Stats = { STR: 10, AGI: 10, INT: 10, VIT: 10, DEX: 10, LUK: 10 };

const SHIPPED_CURVE_TO_NEXT = [
  100, 120, 144, 173, 208, 250, 300, 360, 432, 518, 622, 746, 895, 1074, 1289, 1547, 1856, 2227,
  2672, 0,
] as const;

const content = loadShippedContent();

describe('progression rules from shipped content', () => {
  it('makes each level cost 20% more XP than the previous', () => {
    const ratio = content.progression.xpGrowthRatio;
    expect(xpMultiplierForLevel(1, ratio)).toBe(1);
    expect(xpMultiplierForLevel(2, ratio)).toBeCloseTo(1.2);
    expect(xpMultiplierForLevel(3, ratio)).toBeCloseTo(1.44);
    expect(xpMultiplierForLevel(4, ratio) / xpMultiplierForLevel(3, ratio)).toBeCloseTo(ratio);
  });

  it('lists the proposed XP to next level for levels 1 through 20', () => {
    const curve = {
      xpForLevelTwo: content.progression.xpForLevelTwo,
      xpGrowthRatio: content.progression.xpGrowthRatio,
      levelCap: content.progression.levelCap,
    };
    expect(content.progression.xpForLevelTwo).toBe(100);
    expect(content.progression.levelCap).toBe(20);
    const row = SHIPPED_CURVE_TO_NEXT.map((_, index) => xpToNextLevel(index + 1, curve));
    expect(row).toEqual([...SHIPPED_CURVE_TO_NEXT]);
    for (let level = 1; level < curve.levelCap - 1; level += 1) {
      const ratio = xpToNextLevel(level + 1, curve) / xpToNextLevel(level, curve);
      expect(ratio).toBeGreaterThan(1.19);
      expect(ratio).toBeLessThan(1.21);
    }
    expect(xpToReachLevel(1, curve)).toBe(0);
    expect(xpToReachLevel(2, curve)).toBe(100);
    expect(xpToReachLevel(20, curve)).toBe(15533);
    expect(xpIntoLevel(2, 100, curve)).toBe(0);
    expect(xpIntoLevel(1, 40, curve)).toBe(40);
    expect(() => xpToNextLevel(0, curve)).toThrow(/level/);
  });

  it('adds 2 to every stat and grants 5 free points on level-up', () => {
    const stats = {
      STR: 10,
      AGI: 10,
      INT: 10,
      VIT: 10,
      DEX: 10,
      LUK: 10,
    };
    const next = applyLevelUp(stats, 1, content.progression);
    expect(next.stats).toEqual({
      STR: 12,
      AGI: 12,
      INT: 12,
      VIT: 12,
      DEX: 12,
      LUK: 12,
    });
    expect(next.unspentPoints).toBe(6);
    expect(stats.STR).toBe(10);
  });

  it('keeps allocation pending until confirm and refuses an overspend', () => {
    const pending = zeroStats();
    const one = stepPending(pending, 'STR', 1, 5);
    expect(one.STR).toBe(1);
    expect(stepPending(one, 'STR', -1, 5).STR).toBe(0);
    expect(stepPending(pending, 'STR', -1, 5)).toBe(pending);
    let spent = pending;
    for (let point = 0; point < 5; point += 1) spent = stepPending(spent, 'AGI', 1, 5);
    expect(spent.AGI).toBe(5);
    expect(stepPending(spent, 'INT', 1, 5)).toEqual(spent);
    expect(() => confirmAllocation(STARTING, zeroStats(), 5, { ...spent, STR: 1 })).toThrow(
      /unspent/,
    );
    const confirmed = confirmAllocation(STARTING, zeroStats(), 5, spent);
    expect(confirmed.stats.AGI).toBe(15);
    expect(confirmed.allocated.AGI).toBe(5);
    expect(confirmed.unspent).toBe(0);
    expect(STARTING.AGI).toBe(10);
    expect(confirmed.stats.STR).toBe(10);
  });

  it('derives HP, damage, crit, and defence from the combat formulas', () => {
    const rules = {
      maxHpBase: content.combat.player.maxHpBase,
      maxHpPerVit: content.combat.player.maxHpPerVit,
      defencePerVit: content.combat.player.defencePerVit,
      critChancePerLuk: content.combat.critChancePerLuk,
      meleeBase: content.combat.attacks.melee.baseDamage,
      meleeScale: content.combat.attacks.melee.statScale,
      rangedBase: content.combat.attacks.ranged.baseDamage,
      rangedScale: content.combat.attacks.ranged.statScale,
      magicBase: content.combat.attacks.magic.baseDamage,
      magicScale: content.combat.attacks.magic.statScale,
    };
    expect(derivedCombat(STARTING, rules)).toEqual({
      maxHp: 120,
      defence: 4,
      melee: 14,
      ranged: 10,
      magic: 15,
      critChance: 0.04,
    });
    const leveled = applyLevelUp(STARTING, 0, content.progression).stats;
    const grown = derivedCombat(leveled, rules);
    expect(grown.maxHp).toBe(136);
    expect(grown.defence).toBeCloseTo(4.8);
    expect(grown.melee).toBeCloseTo(15.6);
    expect(grown.ranged).toBeCloseTo(11.2);
    expect(grown.magic).toBeCloseTo(16.4);
    expect(grown.critChance).toBeCloseTo(0.048);
  });

  it('rebuilds a level from base stats and drops allocations that no longer fit', () => {
    const curve = {
      xpForLevelTwo: content.progression.xpForLevelTwo,
      xpGrowthRatio: content.progression.xpGrowthRatio,
      levelCap: content.progression.levelCap,
    };
    const rules = { ...content.progression, curve };
    const allocated = { ...zeroStats(), STR: 3 };
    const built = progressAtLevel(3, STARTING, allocated, rules);
    expect(built.level).toBe(3);
    expect(built.stats.STR).toBe(17);
    expect(built.unspent).toBe(7);
    expect(built.droppedAllocation).toBe(false);
    const dropped = progressAtLevel(1, STARTING, allocated, rules);
    expect(dropped.droppedAllocation).toBe(true);
    expect(dropped.stats).toEqual(STARTING);
    expect(dropped.unspent).toBe(0);
    expect(progressAtLevel(99, STARTING, zeroStats(), rules).level).toBe(20);
  });

  it('matches a class only when every approved threshold is met', () => {
    const base = { STR: 10, AGI: 10, INT: 10, VIT: 10, DEX: 10, LUK: 10 };
    expect(classIdsMeetingThresholds(base, content.classes.classes)).toEqual([]);
    expect(
      classIdsMeetingThresholds({ ...base, STR: 60, VIT: 40 }, content.classes.classes),
    ).toEqual(['warrior']);
    expect(
      classIdsMeetingThresholds({ ...base, STR: 59, VIT: 40 }, content.classes.classes),
    ).toEqual([]);
    expect(
      classIdsMeetingThresholds(
        { STR: 60, AGI: 60, INT: 60, VIT: 40, DEX: 40, LUK: 10 },
        content.classes.classes,
      ),
    ).toEqual(['warrior', 'archer', 'mage']);
  });
});
