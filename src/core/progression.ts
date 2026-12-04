export const STAT_IDS = ['STR', 'AGI', 'INT', 'VIT', 'DEX', 'LUK'] as const;

export type StatId = (typeof STAT_IDS)[number];

export type Stats = Record<StatId, number>;

export interface LevelUpRules {
  levelUpAllStats: number;
  freePointsPerLevel: number;
}

export interface XpCurve {
  xpForLevelTwo: number;
  xpGrowthRatio: number;
  levelCap: number;
}

export interface ProgressionRules extends LevelUpRules {
  curve: XpCurve;
  refillHpOnLevelUp: boolean;
  levelUpFlashTicks: number;
}

export interface ClassThresholds {
  id: string;
  thresholds: Partial<Record<StatId, number>>;
}

export interface DerivedCombat {
  maxHp: number;
  defence: number;
  melee: number;
  ranged: number;
  magic: number;
  critChance: number;
}

export interface CombatStatRules {
  maxHpBase: number;
  maxHpPerVit: number;
  defencePerVit: number;
  critChancePerLuk: number;
  /** Base crit damage multiplier. Only the character sheet reads it. */
  critMultiplier?: number;
  meleeBase: number;
  meleeScale: number;
  rangedBase: number;
  rangedScale: number;
  magicBase: number;
  magicScale: number;
}

/** XP to leave `level`, relative to the XP required to leave level 1. */
export function xpMultiplierForLevel(level: number, growthRatio: number): number {
  if (!Number.isInteger(level) || level < 1) {
    throw new Error('level must be an integer >= 1');
  }
  if (!(growthRatio > 0)) throw new Error('growth ratio must be positive');
  return growthRatio ** (level - 1);
}

export function progressionRulesFromContent(
  progression: {
    xpForLevelTwo: number;
    xpGrowthRatio: number;
    levelCap: number;
    levelUpAllStats: number;
    freePointsPerLevel: number;
    refillHpOnLevelUp: boolean;
  },
  levelUpFlashTicks: number,
): ProgressionRules {
  return {
    curve: {
      xpForLevelTwo: progression.xpForLevelTwo,
      xpGrowthRatio: progression.xpGrowthRatio,
      levelCap: progression.levelCap,
    },
    levelUpAllStats: progression.levelUpAllStats,
    freePointsPerLevel: progression.freePointsPerLevel,
    refillHpOnLevelUp: progression.refillHpOnLevelUp,
    levelUpFlashTicks,
  };
}

export function zeroStats(): Stats {
  return { STR: 0, AGI: 0, INT: 0, VIT: 0, DEX: 0, LUK: 0 };
}

export function sumStats(stats: Stats): number {
  let total = 0;
  for (const id of STAT_IDS) total += stats[id];
  return total;
}

/**
 * XP required to leave `level`. Each step rounds, so the next bar is about
 * 20% more than the previous whole number. The cap has no further level.
 */
export function xpToNextLevel(level: number, curve: XpCurve): number {
  assertLevel(level);
  assertCurve(curve);
  if (level >= curve.levelCap) return 0;
  let xp = curve.xpForLevelTwo;
  for (let step = 1; step < level; step += 1) xp = growXp(xp, curve.xpGrowthRatio);
  return xp;
}

/** Total XP required to arrive at `level` with an empty bar. Level 1 is 0. */
export function xpToReachLevel(level: number, curve: XpCurve): number {
  assertLevel(level);
  assertCurve(curve);
  if (level > curve.levelCap) throw new Error('level is above the cap');
  let total = 0;
  for (let current = 1; current < level; current += 1) {
    total += xpToNextLevel(current, curve);
  }
  return total;
}

export function xpIntoLevel(level: number, totalXp: number, curve: XpCurve): number {
  if (!Number.isInteger(totalXp) || totalXp < 0)
    throw new Error('xp must be a nonnegative integer');
  return totalXp - xpToReachLevel(level, curve);
}

/**
 * Pending points are not spent yet. A step that would go below zero or past
 * the unspent pool is ignored.
 */
export function stepPending(pending: Stats, stat: StatId, delta: number, unspent: number): Stats {
  if (!STAT_IDS.includes(stat)) throw new Error('unknown stat');
  if (delta !== 1 && delta !== -1) throw new Error('pending step must be 1 or -1');
  if (!Number.isInteger(unspent) || unspent < 0)
    throw new Error('unspent points must be nonnegative');
  const next = { ...pending, [stat]: pending[stat] + delta };
  if (next[stat] < 0) return pending;
  if (sumStats(next) > unspent) return pending;
  return next;
}

export interface ConfirmedAllocation {
  stats: Stats;
  allocated: Stats;
  unspent: number;
}

/** Applies pending points. Throws if they are negative or cost more than the pool. */
export function confirmAllocation(
  stats: Stats,
  allocated: Stats,
  unspent: number,
  pending: Stats,
): ConfirmedAllocation {
  for (const id of STAT_IDS) {
    if (!Number.isInteger(pending[id]) || pending[id] < 0) {
      throw new Error('pending points must be nonnegative integers');
    }
  }
  const cost = sumStats(pending);
  if (cost > unspent) throw new Error('not enough unspent points');
  const nextStats = { ...stats };
  const nextAllocated = { ...allocated };
  for (const id of STAT_IDS) {
    nextStats[id] += pending[id];
    nextAllocated[id] += pending[id];
  }
  return { stats: nextStats, allocated: nextAllocated, unspent: unspent - cost };
}

export function derivedCombat(stats: Stats, rules: CombatStatRules): DerivedCombat {
  return {
    maxHp: Math.max(1, Math.round(rules.maxHpBase + stats.VIT * rules.maxHpPerVit)),
    defence: stats.VIT * rules.defencePerVit,
    melee: rules.meleeBase + stats.STR * rules.meleeScale,
    ranged: rules.rangedBase + stats.AGI * rules.rangedScale,
    magic: rules.magicBase + stats.INT * rules.magicScale,
    critChance: Math.min(1, rules.critChancePerLuk * stats.LUK),
  };
}

export interface BuiltProgress {
  level: number;
  stats: Stats;
  allocated: Stats;
  unspent: number;
  droppedAllocation: boolean;
}

/** Rebuilds stats for a debug level jump. Allocations that no longer fit are cleared. */
export function progressAtLevel(
  level: number,
  base: Stats,
  allocated: Stats,
  rules: LevelUpRules & { curve: XpCurve },
): BuiltProgress {
  if (!Number.isInteger(level)) throw new Error('level must be an integer');
  const clamped = Math.min(rules.curve.levelCap, Math.max(1, level));
  const earned = (clamped - 1) * rules.freePointsPerLevel;
  const spent = sumStats(allocated);
  const droppedAllocation = spent > earned;
  const kept = droppedAllocation ? zeroStats() : { ...allocated };
  const stats = { ...base };
  for (const id of STAT_IDS) {
    stats[id] = base[id] + (clamped - 1) * rules.levelUpAllStats + kept[id];
  }
  return {
    level: clamped,
    stats,
    allocated: kept,
    unspent: earned - sumStats(kept),
    droppedAllocation,
  };
}

/**
 * Whole-number growth. `ratio` 1.2 becomes ×12/10 so a binary float cannot
 * land on the wrong side of a rounding boundary.
 */
function growXp(xp: number, ratio: number): number {
  const text = ratio.toString();
  const dot = text.indexOf('.');
  if (dot === -1) return Math.round(xp * ratio);
  const decimals = text.length - dot - 1;
  const factor = 10 ** decimals;
  const scaled = Math.round(ratio * factor);
  return Math.round((xp * scaled) / factor);
}

function assertLevel(level: number): void {
  if (!Number.isInteger(level) || level < 1) throw new Error('level must be an integer >= 1');
}

function assertCurve(curve: XpCurve): void {
  if (!Number.isInteger(curve.xpForLevelTwo) || curve.xpForLevelTwo <= 0) {
    throw new Error('xp for level two must be a positive integer');
  }
  if (!(curve.xpGrowthRatio > 1)) throw new Error('growth ratio must be greater than 1');
  if (!Number.isInteger(curve.levelCap) || curve.levelCap < 1) {
    throw new Error('level cap must be a positive integer');
  }
}

export function applyLevelUp(
  stats: Stats,
  unspentPoints: number,
  rules: LevelUpRules,
): { stats: Stats; unspentPoints: number } {
  const next: Stats = { ...stats };
  for (const id of STAT_IDS) next[id] += rules.levelUpAllStats;
  return {
    stats: next,
    unspentPoints: unspentPoints + rules.freePointsPerLevel,
  };
}

export function classIdsMeetingThresholds(
  stats: Stats,
  classes: readonly ClassThresholds[],
): string[] {
  return classes
    .filter((entry) =>
      Object.entries(entry.thresholds).every(([stat, minimum]) => {
        if (minimum === undefined) return true;
        return stats[stat as StatId] >= minimum;
      }),
    )
    .map((entry) => entry.id);
}
