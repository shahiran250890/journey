import { z } from 'zod';
import {
  EQUIP_SLOTS,
  GEAR_LIMITS,
  clampTo,
  emptyEquipment,
  type ItemInstance,
} from '../loot/types.ts';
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

export const CHARACTER_SAVE_VERSION = 4;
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

const characterSaveV3Schema = z
  .object({
    revision: z.literal(3),
    ...characterFields,
    /** Null means the older save had no HP, so the load restores a full bar. */
    hp: z.number().finite().nonnegative().nullable(),
    alive: z.boolean(),
  })
  .strict();

const itemLineSchema = z
  .object({
    stat: z.enum(STAT_IDS),
    amount: z
      .number()
      .int()
      .positive()
      .transform((value) => clampTo(value, GEAR_LIMITS.lineAmount)),
    source: z.enum(['base', 'affix']),
  })
  .strict();

/** A finite number clamped into the gear limits rather than rejected. */
function bounded(limits: { min: number; max: number }) {
  return z
    .number()
    .finite()
    .transform((value) => clampTo(value, limits));
}

const itemPassiveSchema = z.discriminatedUnion('kind', [
  z
    .object({
      kind: z.literal('crit-chance'),
      critChanceBonus: bounded(GEAR_LIMITS.critChanceBonus),
    })
    .strict(),
  z
    .object({
      kind: z.literal('heal-on-kill'),
      healOnKill: z
        .number()
        .int()
        .transform((value) => clampTo(value, GEAR_LIMITS.healOnKill)),
    })
    .strict(),
  z.object({ kind: z.literal('lifesteal'), lifesteal: bounded(GEAR_LIMITS.lifesteal) }).strict(),
  z
    .object({
      kind: z.literal('move-speed'),
      moveSpeedMultiplier: bounded(GEAR_LIMITS.moveSpeedMultiplier),
    })
    .strict(),
  z
    .object({
      kind: z.literal('crit-damage'),
      critMultiplierBonus: bounded(GEAR_LIMITS.critMultiplierBonus),
    })
    .strict(),
]);

const itemSchema = z
  .object({
    instanceId: z.string().min(1),
    baseId: z.string().min(1),
    name: z.string().min(1),
    slot: z.enum(EQUIP_SLOTS),
    rarity: z.enum(['common', 'rare', 'epic', 'legendary', 'mythical', 'unique']),
    color: z.string().regex(/^#[0-9a-fA-F]{6}$/),
    lines: z.array(itemLineSchema).max(GEAR_LIMITS.linesPerItem),
    passive: itemPassiveSchema.nullable(),
  })
  .strict();

const equipmentSchema = z
  .object({
    weapon: z.string().min(1).nullable(),
    armour: z.string().min(1).nullable(),
    helmet: z.string().min(1).nullable(),
    boots: z.string().min(1).nullable(),
    accessory: z.string().min(1).nullable(),
    artifact: z.string().min(1).nullable(),
  })
  .strict();

const characterSaveSchema = z
  .object({
    revision: z.literal(4),
    ...characterFields,
    /** Null means the older save had no HP, so the load restores a full bar. */
    hp: z.number().finite().nonnegative().nullable(),
    alive: z.boolean(),
    items: z.array(itemSchema).max(GEAR_LIMITS.savedItems),
    equipment: equipmentSchema,
    nextItemSerial: z.number().int().positive(),
  })
  .strict();

export type CharacterSave = z.infer<typeof characterSaveSchema>;

const STARTING_STATS: Stats = { STR: 10, AGI: 10, INT: 10, VIT: 10, DEX: 10, LUK: 10 };

/** A level-1 character with no position yet. Migrated stubs land here. */
export function freshCharacterSave(): CharacterSave {
  return {
    revision: 4,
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
    items: [],
    equipment: emptyEquipment(),
    nextItemSerial: 1,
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
  assertItems(save);
  return save;
}

function assertItems(save: CharacterSave): void {
  const ids = new Set<string>();
  for (const item of save.items) {
    if (ids.has(item.instanceId)) throw new Error('save has a duplicate item');
    ids.add(item.instanceId);
    if (item.slot === 'artifact' && item.passive === null) {
      throw new Error('save artifact is missing its passive');
    }
    if (item.slot !== 'artifact' && item.passive !== null) {
      throw new Error('save gear cannot carry a passive');
    }
    const serial = itemSerial(item.instanceId);
    if (serial !== null && serial >= save.nextItemSerial) {
      throw new Error('save item serial collides with the next id');
    }
  }
  for (const slot of EQUIP_SLOTS) {
    const id = save.equipment[slot];
    if (id === null) continue;
    const item = save.items.find((candidate) => candidate.instanceId === id);
    if (!item) throw new Error('save equips a missing item');
    if (item.slot !== slot) throw new Error('save equips an item in the wrong slot');
  }
}

function itemSerial(instanceId: string): number | null {
  const match = /^item-(\d+)$/.exec(instanceId);
  if (!match) return null;
  return Number(match[1]);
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
  {
    fromVersion: 3,
    toVersion: 4,
    migrate(data) {
      const save = characterSaveV3Schema.parse(data);
      return {
        ...save,
        revision: 4 as const,
        items: [] as ItemInstance[],
        equipment: emptyEquipment(),
        nextItemSerial: 1,
      };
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
