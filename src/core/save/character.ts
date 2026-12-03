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
import { NewerSaveError } from './migrate.ts';
import { m0Migrations, parseM0Save } from './m0.ts';
import type { Migration, SaveStore } from './types.ts';

export const CHARACTER_SAVE_VERSION = 3;
export const CHARACTER_SLOT = 'slot-1';
/** Raw copy of a newer-version record. The original slot is left untouched. */
export const NEWER_SAVE_BACKUP_SLOT = 'slot-1-newer';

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

const characterFields = {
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
};

/** Version 2 had no HP. Migration treats a missing HP as a full bar. */
const characterSaveV2Schema = z
  .object({
    revision: z.literal(2),
    ...characterFields,
  })
  .strict();

const characterSaveSchema = z
  .object({
    revision: z.literal(3),
    ...characterFields,
    /** Null means the older save had no HP, so the load restores a full bar. */
    hp: z.number().finite().nonnegative().nullable(),
    alive: z.boolean(),
  })
  .strict();

export type CharacterSave = z.infer<typeof characterSaveSchema>;

const STARTING_STATS: Stats = { STR: 10, AGI: 10, INT: 10, VIT: 10, DEX: 10, LUK: 10 };

/** A level-1 character with no position yet. Migrated stubs land here. */
export function freshCharacterSave(): CharacterSave {
  return {
    revision: 3,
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
    hp: null,
    alive: true,
  };
}

function version2Character(): z.infer<typeof characterSaveV2Schema> {
  const save = freshCharacterSave();
  return {
    revision: 2,
    level: save.level,
    xp: save.xp,
    baseStats: save.baseStats,
    allocated: save.allocated,
    unspent: save.unspent,
    zoneId: save.zoneId,
    x: save.x,
    y: save.y,
    style: save.style,
    placed: save.placed,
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
      return version2Character();
    },
  },
  {
    fromVersion: 2,
    toVersion: 3,
    migrate(data) {
      const save = characterSaveV2Schema.parse(data);
      return { ...save, revision: 3 as const, hp: null, alive: true };
    },
  },
];

export type CharacterLoad =
  | { kind: 'empty' }
  | { kind: 'ready'; save: CharacterSave }
  | { kind: 'newer'; version: number }
  | { kind: 'corrupt' };

/**
 * A missing slot is empty. A corrupt record warns and starts fresh.
 * A newer version is returned as-is: the slot is not rewritten.
 */
export async function readCharacterSlot(
  store: SaveStore<CharacterSave>,
  slotId: string,
): Promise<CharacterLoad> {
  try {
    const save = await store.load(slotId);
    if (save == null) return { kind: 'empty' };
    return { kind: 'ready', save };
  } catch (error) {
    if (error instanceof NewerSaveError) return { kind: 'newer', version: error.version };
    console.warn('Save is corrupt. Starting a fresh character.', error);
    return { kind: 'corrupt' };
  }
}
