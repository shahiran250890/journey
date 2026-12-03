import { z } from 'zod';
import {
  STAT_IDS,
  progressAtLevel,
  xpToNextLevel,
  xpToReachLevel,
  zeroStats,
  type ProgressionRules,
  type Stats,
} from '../progression.ts';
import { m0Migrations, parseM0Save } from './m0.ts';
import type { Migration, SaveStore } from './types.ts';

export const CHARACTER_SAVE_VERSION = 2;
export const CHARACTER_SLOT = 'slot-1';

const statBlock = z
  .object({
    STR: z.number().int().nonnegative(),
    AGI: z.number().int().nonnegative(),
    INT: z.number().int().nonnegative(),
    VIT: z.number().int().nonnegative(),
    DEX: z.number().int().nonnegative(),
    LUK: z.number().int().nonnegative(),
  })
  .strict();

const characterSaveSchema = z
  .object({
    revision: z.literal(2),
    level: z.number().int().positive(),
    xp: z.number().int().nonnegative(),
    baseStats: statBlock,
    allocated: statBlock,
    unspent: z.number().int().nonnegative(),
    zoneId: z.string().min(1),
    x: z.number().finite(),
    y: z.number().finite(),
    style: z.enum(['melee', 'magic', 'ranged']),
    placed: z.boolean(),
  })
  .strict();

export type CharacterSave = z.infer<typeof characterSaveSchema>;

const STARTING_STATS: Stats = { STR: 10, AGI: 10, INT: 10, VIT: 10, DEX: 10, LUK: 10 };

/** A level-1 character with no position yet. Migrated stubs land here. */
export function freshCharacterSave(): CharacterSave {
  return {
    revision: 2,
    level: 1,
    xp: 0,
    baseStats: { ...STARTING_STATS },
    allocated: zeroStats(),
    unspent: 0,
    zoneId: 'town',
    x: 0,
    y: 0,
    style: 'melee',
    placed: false,
  };
}

/**
 * Accepts a version-2 character only when level, XP, allocations, and unspent
 * points agree with the progression rules. Anything else is corrupt.
 */
export function parseCharacterSave(data: unknown, rules: ProgressionRules): CharacterSave {
  const save = characterSaveSchema.parse(data);
  const built = progressAtLevel(save.level, save.baseStats, save.allocated, rules);
  if (built.level !== save.level) throw new Error('save level is outside the curve');
  if (built.droppedAllocation) throw new Error('save allocations do not fit the level');
  if (built.unspent !== save.unspent) throw new Error('save unspent points do not match the level');
  for (const id of STAT_IDS) {
    if (save.baseStats[id] < 0) throw new Error('save base stat is negative');
  }
  const reached = xpToReachLevel(save.level, rules.curve);
  if (save.xp < reached) throw new Error('save xp is below the level');
  const next = xpToNextLevel(save.level, rules.curve);
  if (next > 0 && save.xp >= reached + next) throw new Error('save xp belongs to a higher level');
  return save;
}

export const characterMigrations: readonly Migration[] = [
  ...m0Migrations,
  {
    fromVersion: 1,
    toVersion: 2,
    migrate(data) {
      parseM0Save(data);
      return freshCharacterSave();
    },
  },
];

/** A missing slot is null. A record that cannot be migrated or parsed warns and starts fresh. */
export async function loadCharacterOrFresh(
  store: SaveStore<CharacterSave>,
  slotId: string,
): Promise<CharacterSave | null> {
  try {
    return await store.load(slotId);
  } catch (error) {
    console.warn('Save is corrupt. Starting a fresh character.', error);
    return null;
  }
}
