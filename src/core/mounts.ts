import type { ContentBundle } from './content/load.ts';
import { STAT_IDS, zeroStats, type Stats } from './progression.ts';
import { MOUNT_GRADES, type MountGrade } from './quests/types.ts';

export interface MountGradeDef {
  id: MountGrade;
  name: string;
  /** Added to riding speed: 0.3 is +30%. */
  speedBonus: number;
  /** Stat bonus while the mount is owned, riding or not. */
  stats: Stats;
  /** Extra Cave Warden HP and damage fractions for this best owned grade. */
  bossScaling: { hp: number; damage: number };
}

export interface MountRules {
  /** Lowest grade first. */
  grades: readonly MountGradeDef[];
  speedCapMultiplier: number;
  dungeon: { autoDismountOnEnter: boolean; allowSummonInside: boolean };
  /** Zones with the dungeon role (content/world.json). */
  dungeonZoneIds: readonly string[];
}

export function isMountGrade(value: unknown): value is MountGrade {
  return typeof value === 'string' && (MOUNT_GRADES as readonly string[]).includes(value);
}

/** Rank of a grade, 0 for none. A higher rank replaces a lower one. */
export function mountRank(grade: MountGrade | null): number {
  return grade === null ? 0 : MOUNT_GRADES.indexOf(grade) + 1;
}

export function betterMount(a: MountGrade | null, b: MountGrade | null): MountGrade | null {
  return mountRank(b) > mountRank(a) ? b : a;
}

export function mountRulesFromContent(content: ContentBundle): MountRules {
  return {
    grades: content.mounts.grades.map((grade) => {
      const stats = zeroStats();
      for (const id of STAT_IDS) stats[id] = grade.stats[id] ?? 0;
      return {
        id: grade.id,
        name: grade.name,
        speedBonus: grade.speedBonus,
        stats,
        bossScaling: { ...grade.bossScaling },
      };
    }),
    speedCapMultiplier: content.mounts.speedCapMultiplier,
    dungeon: {
      autoDismountOnEnter: content.mounts.dungeon.autoDismountOnEnter,
      allowSummonInside: content.mounts.dungeon.allowSummonInside,
    },
    dungeonZoneIds: content.world.zones
      .filter((zone) => zone.role === 'dungeon')
      .map((zone) => zone.id),
  };
}

export function mountGradeDef(
  rules: MountRules | undefined,
  grade: MountGrade | null,
): MountGradeDef | null {
  if (!rules || grade === null) return null;
  return rules.grades.find((entry) => entry.id === grade) ?? null;
}

/** Stat bonus of the best owned mount (zeros with no mount). */
export function mountBonusStats(rules: MountRules | undefined, grade: MountGrade | null): Stats {
  const def = mountGradeDef(rules, grade);
  return def ? { ...def.stats } : zeroStats();
}

/**
 * Move speed multiplier. Unmounted: the gear (Wind Charm) multiplier alone.
 * Mounted: gear times the mount's riding multiplier, capped at the speed cap.
 */
export function mountSpeedMultiplier(
  rules: MountRules | undefined,
  grade: MountGrade | null,
  mounted: boolean,
  gearMultiplier: number,
): number {
  const def = mounted ? mountGradeDef(rules, grade) : null;
  if (!def || !rules) return gearMultiplier;
  return Math.min(rules.speedCapMultiplier, gearMultiplier * (1 + def.speedBonus));
}

/** Cave Warden multipliers for the best owned mount grade (1 with no mount). */
export function bossMountScaling(
  rules: MountRules | undefined,
  grade: MountGrade | null,
): { hp: number; damage: number } {
  const def = mountGradeDef(rules, grade);
  return def
    ? { hp: 1 + def.bossScaling.hp, damage: 1 + def.bossScaling.damage }
    : { hp: 1, damage: 1 };
}
