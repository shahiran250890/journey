import type { MonsterDef, CampSite } from './combat/types.ts';
import type { ContentBundle } from './content/load.ts';
import type { MountGrade } from './quests/types.ts';
import type { SeededRng } from './rng.ts';

export type HiddenDungeonContent = NonNullable<ContentBundle['hiddenDungeon']>;
export type HiddenDungeonRules = HiddenDungeonContent;

export interface ZoneMonsterScaling {
  hpMultiplier: number;
  damageMultiplier: number;
  defenceBonus: number;
  counts?: Readonly<Record<string, number>>;
}

export interface MountDropEffect {
  zoneId: string;
  x: number;
  y: number;
  grade: MountGrade;
  until: number;
  text: string;
}

const tidy = (value: number): number => Math.round(value * 1000) / 1000;

/** The same monster type with this zone's multiplier applied to the current M9 values. */
export function monsterForZone(
  def: MonsterDef,
  scaling: ZoneMonsterScaling | undefined,
  camp?: Pick<CampSite, 'monsterId'>,
): MonsterDef {
  if (!scaling) return def;
  const count = camp ? scaling.counts?.[camp.monsterId] : undefined;
  return {
    ...def,
    hp: tidy(def.hp * scaling.hpMultiplier),
    damage: tidy(def.damage * scaling.damageMultiplier),
    defence: tidy(def.defence + scaling.defenceBonus),
    count: count ?? def.count,
  };
}

/** One independent, mutually exclusive mount roll for a hidden-dungeon kill. */
export function rollHiddenMount(
  rules: HiddenDungeonRules,
  rng: SeededRng,
): { grade: 'rare' | 'epic' | 'legendary'; duplicateGold: number } | null {
  const ticket = rng.nextInt(0, rules.mountDrops.chanceScale);
  let cursor = 0;
  for (const drop of rules.mountDrops.grades) {
    cursor += drop.chance;
    if (ticket < cursor) return { grade: drop.grade, duplicateGold: drop.duplicateGold };
  }
  return null;
}

export function zoneScalingFromContent(
  content: ContentBundle,
): Record<string, ZoneMonsterScaling> | undefined {
  const hidden = content.hiddenDungeon;
  return hidden ? { [hidden.zone.id]: { ...hidden.monsters } } : undefined;
}
