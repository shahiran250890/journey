import type { ContentBundle } from '../content/load.ts';
import type { RarityId } from '../loot/types.ts';
import { rarityAtLeast } from '../loot/types.ts';
import { classIdsMeetingThresholds, type Stats } from '../progression.ts';
import type { SeededRng } from '../rng.ts';
import { rollRarity } from '../rarity.ts';
import {
  CLASS_IDS,
  type CharacterClass,
  type ClassDef,
  type ClassId,
  type ClassRules,
  type SkillDef,
  type SkillSlot,
} from './types.ts';

export function isClassId(value: string): value is ClassId {
  return (CLASS_IDS as readonly string[]).includes(value);
}

/** Classes, skills, and the proposed class numbers from content/classes.json. */
export function classRulesFromContent(content: ContentBundle): ClassRules {
  const tuning = content.classes.tuning;
  const classes: ClassDef[] = content.classes.classes.map((entry) => {
    const skills = entry.skills.map((skill): SkillDef => ({
      id: skill.id,
      name: skill.name,
      tier: skill.tier,
      effect: 'effect' in skill && typeof skill.effect === 'string' ? skill.effect : null,
      tuning: tuning.skills[skill.id as keyof typeof tuning.skills],
    }));
    const [first, second, extra] = skills;
    if (!first || !second || !extra) throw new Error(`${entry.id} needs three skills`);
    return {
      id: entry.id,
      name: entry.name,
      thresholds: { ...entry.thresholds },
      skills: [first, second, extra] as const,
      bonus: { ...tuning.classBonus[entry.id] },
      color: tuning.cosmetics.classColors[entry.id],
    };
  });
  return {
    classes,
    rarityWeights: content.rarity.tiers.map((tier) => ({ id: tier.id, weight: tier.weight })),
    questRarities: [...content.classes.classQuestRewardRarities],
    extraSkillMinRarity: 'legendary',
    bonusMultipliers: { ...tuning.rarityBonusMultipliers },
    looks: structuredClone(tuning.cosmetics.tiers),
    bossStatusMultiplier: tuning.bossStatusMultiplier,
    hotkeys: [...tuning.hotkeys],
  };
}

export function classDef(rules: ClassRules, id: ClassId): ClassDef {
  const found = rules.classes.find((entry) => entry.id === id);
  if (!found) throw new Error(`unknown class ${id}`);
  return found;
}

/**
 * Path A: every class whose thresholds the character's own stats meet. Only
 * a classless character qualifies; with a class, nothing unlocks or switches.
 */
export function eligibleClasses(
  stats: Stats,
  current: CharacterClass | null,
  rules: ClassRules,
): ClassId[] {
  if (current) return [];
  return classIdsMeetingThresholds(stats, rules.classes).filter(isClassId);
}

/**
 * A class rarity roll on the approved weights. `allowed` narrows the tiers
 * (Path B: Legendary, Mythical, Unique) and the weights are renormalised over
 * what is left. A forced debug rarity wins, raised to the lowest allowed tier
 * if it falls below it.
 */
export function rollClassRarity(
  rng: SeededRng,
  rules: ClassRules,
  allowed: readonly RarityId[] | null,
  forced: RarityId | null,
): RarityId {
  const tiers = rules.rarityWeights.filter((tier) => !allowed || allowed.includes(tier.id));
  const lowest = tiers[0]?.id;
  if (!lowest) throw new Error('no class rarity tiers');
  if (forced) {
    return tiers.some((tier) => tier.id === forced) ? forced : lowest;
  }
  return rollRarity(rng, tiers) as RarityId;
}

/** Class base stats: the class bonus times the rarity multiplier, rounded. */
export function classBonusStats(current: CharacterClass | null, rules: ClassRules): Stats {
  const stats: Stats = { STR: 0, AGI: 0, INT: 0, VIT: 0, DEX: 0, LUK: 0 };
  if (!current) return stats;
  const def = classDef(rules, current.id);
  const multiplier = rules.bonusMultipliers[current.rarity];
  for (const [stat, amount] of Object.entries(def.bonus)) {
    if (amount === undefined) continue;
    stats[stat as keyof Stats] = Math.round(amount * multiplier);
  }
  return stats;
}

export function hasExtraSkill(rarity: RarityId, rules: ClassRules): boolean {
  return rarityAtLeast(rarity, rules.extraSkillMinRarity);
}

/** The three skill slots for a class. The extra skill unlocks at Legendary+ (or by debug). */
export function skillSlots(
  current: CharacterClass | null,
  rules: ClassRules,
  debugUnlockExtra = false,
): SkillSlot[] {
  if (!current) return [];
  const def = classDef(rules, current.id);
  return def.skills.map((skill, index) => ({
    skill,
    slot: index as 0 | 1 | 2,
    unlocked: skill.tier === 'base' || debugUnlockExtra || hasExtraSkill(current.rarity, rules),
  }));
}
