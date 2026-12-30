import { z } from 'zod';
import {
  EQUIP_SLOTS,
  GEAR_LIMITS,
  RARITY_IDS,
  rarityAtLeast,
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
import { QUEST_STATUSES } from '../quests/types.ts';
import { CLASS_IDS } from '../classes/types.ts';
import { NewerSaveError } from './migrate.ts';
import { m0Migrations, parseM0Save } from './m0.ts';
import type { Migration, SaveStore } from './types.ts';

export const CHARACTER_SAVE_VERSION = 11;
/** The three save slots (M7). Slot 1 keeps the key every earlier version used. */
export const SAVE_SLOT_IDS = ['slot-1', 'slot-2', 'slot-3'] as const;
export type SaveSlotId = (typeof SAVE_SLOT_IDS)[number];
export const CHARACTER_SLOT: SaveSlotId = 'slot-1';
export function isSaveSlotId(value: unknown): value is SaveSlotId {
  return typeof value === 'string' && (SAVE_SLOT_IDS as readonly string[]).includes(value);
}
/** Per-slot copy of a newer-version record (slot-1-newer, slot-2-newer, ...). */
export function newerBackupKey(slotId: string): string {
  return `${slotId}-newer`;
}
/** Per-slot copy of an unreadable record (slot-1-corrupt, ...). */
export function corruptBackupKey(slotId: string): string {
  return `${slotId}-corrupt`;
}
/** Raw copy of a newer-version record. The original slot is left untouched. */
export const NEWER_SAVE_BACKUP_SLOT = 'slot-1-newer';
/** A save that could not be read is copied here before a fresh character starts. */
export const CORRUPT_SAVE_BACKUP_SLOT = 'slot-1-corrupt';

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

const version4Fields = {
  ...characterFields,
  /** Null means the older save had no HP, so the load restores a full bar. */
  hp: z.number().finite().nonnegative().nullable(),
  alive: z.boolean(),
  items: z.array(itemSchema).max(GEAR_LIMITS.savedItems),
  equipment: equipmentSchema,
  nextItemSerial: z.number().int().positive(),
};

const characterSaveV4Schema = z
  .object({
    revision: z.literal(4),
    ...version4Fields,
  })
  .strict();

/** Upper bounds a hand-edited save is clamped into rather than rejected. */
export const SAVE_LIMITS = {
  gold: 999_999_999,
  questProgress: 10_000,
  bossKills: 1_000_000,
  /** One hour at 20 ticks per second; the sim also caps it at the boss's own timer. */
  bossRespawnTicks: 72_000,
  quests: 32,
  /** More are trimmed (the newest are kept), not rejected. */
  groundItems: 64,
  /** One hour; the sim then caps it at the drop lifetime (2,400 ticks today). */
  groundTicksLeft: 72_000,
  /** Mana; the sim then caps it at the character's max mana. */
  mana: 100_000,
  /** Five minutes; longer than any skill cooldown. */
  skillCooldownTicks: 6_000,
  /** Saved skill cooldowns beyond this many are dropped. */
  skillCooldowns: 16,
  /** Time played, in ticks: about 3.4 years at 20 ticks per second. */
  playTicks: 2_147_483_647,
  /** Latest save time accepted, in ms since 1970 (the largest Date). */
  savedAt: 8_640_000_000_000_000,
} as const;

/**
 * A whole-number counter clamped into 0..limit. Any number is accepted,
 * including fractions and values past 2^53 such as 1e308 (which `int()`
 * would reject and so throw the whole save away): it is floored, then
 * clamped. NaN and -Infinity load as 0. Only a non-number is corrupt.
 */
export function clampCounter(value: number, limit: number): number {
  if (Number.isNaN(value)) return 0;
  return Math.min(limit, Math.max(0, Math.floor(value)));
}

const clampedInt = (limit: number) => z.number().transform((value) => clampCounter(value, limit));

const questEntrySchema = z
  .object({
    id: z.string().min(1).max(64),
    status: z.enum(QUEST_STATUSES),
    progress: clampedInt(SAVE_LIMITS.questProgress),
  })
  .strict();

const version5Fields = {
  ...version4Fields,
  gold: clampedInt(SAVE_LIMITS.gold),
  quests: z.array(questEntrySchema).max(SAVE_LIMITS.quests),
};

const characterSaveV5Schema = z
  .object({
    revision: z.literal(5),
    ...version5Fields,
    world: z
      .object({ bossDefeated: z.boolean(), bossKills: clampedInt(SAVE_LIMITS.bossKills) })
      .strict(),
  })
  .strict();

const worldV6Schema = z
  .object({
    bossDefeated: z.boolean(),
    bossKills: clampedInt(SAVE_LIMITS.bossKills),
    /** Ticks until a dead boss may return; 0 means it is alive. */
    bossRespawnTicks: clampedInt(SAVE_LIMITS.bossRespawnTicks),
  })
  .strict();

const characterSaveV6Schema = z
  .object({
    revision: z.literal(6),
    ...version5Fields,
    world: worldV6Schema,
  })
  .strict();

/** The Class Change item id (content locks it to this literal). */
export const CLASS_CHANGE_ITEM_ID = 'class-change';

/** Version 7 items may also be a consumable: the Class Change item. */
const itemV7Schema = itemSchema.extend({ slot: z.enum([...EQUIP_SLOTS, 'consumable']) });

const groundItemSchema = z
  .object({
    zoneId: z.string().min(1).max(64),
    x: z.number().finite(),
    y: z.number().finite(),
    item: itemV7Schema,
    /** Ticks before the drop would have expired. Clamped, never rejected. */
    ticksLeft: clampedInt(SAVE_LIMITS.groundTicksLeft),
  })
  .strict();

/** An oversized ground list is trimmed to the newest SAVE_LIMITS.groundItems, never rejected. */
const groundListSchema = z
  .array(groundItemSchema)
  .transform((ground) => ground.slice(-SAVE_LIMITS.groundItems));

const version7Fields = {
  ...version5Fields,
  items: z.array(itemV7Schema).max(GEAR_LIMITS.savedItems),
  world: worldV6Schema,
  /** Null is classless. */
  class: z
    .object({ id: z.enum(CLASS_IDS), rarity: z.enum(RARITY_IDS) })
    .strict()
    .nullable(),
  /** The special class quest was turned in and the player has not picked a class yet. */
  classChoicePending: z.boolean(),
  /** Items lying on the ground (boss drops included), so a reload keeps them. */
  ground: groundListSchema,
};

const characterSaveV7Schema = z.object({ revision: z.literal(7), ...version7Fields }).strict();

const version8Fields = {
  ...version7Fields,
  /** Current mana. Any number is clamped (non-finite reads as 0). */
  mana: z
    .number()
    .or(z.nan())
    .transform((value) =>
      Number.isFinite(value) ? Math.min(SAVE_LIMITS.mana, Math.max(0, value)) : 0,
    ),
  /** Ticks left on each class skill's cooldown, by skill id. */
  skillCooldowns: z
    .record(z.string().min(1).max(64), clampedInt(SAVE_LIMITS.skillCooldownTicks))
    .transform((cooldowns) =>
      Object.fromEntries(
        Object.entries(cooldowns)
          .filter(([, left]) => left > 0)
          .slice(0, SAVE_LIMITS.skillCooldowns),
      ),
    ),
};

const characterSaveV8Schema = z.object({ revision: z.literal(8), ...version8Fields }).strict();

const characterSaveSchema = z
  .object({
    revision: z.literal(9),
    ...version8Fields,
    /**
     * When this slot was last written (ms since 1970), shown on the title
     * screen. Null for a save migrated from version 8 until its next write.
     * A tampered value is clamped; a non-finite one reads as null.
     */
    savedAt: z
      .number()
      .or(z.nan())
      .nullable()
      .transform((value) =>
        value === null || !Number.isFinite(value)
          ? null
          : Math.min(SAVE_LIMITS.savedAt, Math.max(0, Math.floor(value))),
      ),
    /** Time played on this character, in sim ticks. */
    playTicks: clampedInt(SAVE_LIMITS.playTicks),
  })
  .strict();

const characterSaveV9Schema = characterSaveSchema;

/**
 * Version 10 (M9) stores the best owned mount grade and whether the player is
 * riding. An invalid grade is refused (the save is damaged), never clamped.
 */
const characterSaveV10BaseSchema = z
  .object({
    revision: z.literal(10),
    ...characterSaveSchema.omit({ revision: true }).shape,
    /** Null: no mount owned. */
    mountGrade: z.enum(['common', 'rare', 'epic', 'legendary']).nullable(),
    /** Riding now. Only meaningful with a mount. */
    mounted: z.boolean(),
  })
  .strict();

const characterSaveV10Schema = characterSaveV10BaseSchema.refine(
  (save) => save.mountGrade !== null || !save.mounted,
  { message: 'save is mounted with no mount' },
);

/** Version 11 (M10) stores whether the character opened the hidden dungeon. */
const characterSaveV11Schema = characterSaveV10BaseSchema
  .extend({
    revision: z.literal(11),
    hiddenDungeonOpen: z.boolean(),
  })
  .strict()
  .refine((save) => save.mountGrade !== null || !save.mounted, {
    message: 'save is mounted with no mount',
  })
  .refine((save) => !(save.placed && save.zoneId === 'hidden-dungeon') || save.hiddenDungeonOpen, {
    message: 'save is in the hidden dungeon but its entrance is not open',
  });

export type CharacterSave = z.infer<typeof characterSaveV11Schema>;

const STARTING_STATS: Stats = { STR: 10, AGI: 10, INT: 10, VIT: 10, DEX: 10, LUK: 10 };

/** A level-1 character with no position yet. Migrated stubs land here. */
export function freshCharacterSave(): CharacterSave {
  return {
    revision: 11,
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
    gold: 0,
    quests: [],
    world: { bossDefeated: false, bossKills: 0, bossRespawnTicks: 0 },
    class: null,
    classChoicePending: false,
    ground: [],
    // Loads as a full bar: the sim caps mana at the character's maximum.
    mana: SAVE_LIMITS.mana,
    skillCooldowns: {},
    savedAt: null,
    playTicks: 0,
    mountGrade: null,
    mounted: false,
    hiddenDungeonOpen: false,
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
  const save = characterSaveV11Schema.parse(data);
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
  const questIds = new Set<string>();
  for (const quest of save.quests) {
    if (questIds.has(quest.id)) throw new Error('save has a duplicate quest');
    questIds.add(quest.id);
  }
  return save;
}

function assertItems(save: CharacterSave): void {
  const ids = new Set<string>();
  for (const item of [...save.items, ...save.ground.map((drop) => drop.item)]) {
    if (ids.has(item.instanceId)) throw new Error('save has a duplicate item');
    ids.add(item.instanceId);
    if (item.slot === 'consumable' || item.baseId === CLASS_CHANGE_ITEM_ID) {
      if (item.slot !== 'consumable' || item.baseId !== CLASS_CHANGE_ITEM_ID) {
        throw new Error('save has an unknown consumable');
      }
      if (item.passive !== null || item.lines.length > 0) {
        throw new Error('save Class Change cannot carry stats');
      }
      if (!rarityAtLeast(item.rarity, 'epic')) throw new Error('save Class Change is below Epic');
    } else if (item.slot === 'artifact' && item.passive === null) {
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
  {
    fromVersion: 4,
    toVersion: 5,
    migrate(data) {
      // Quests and gold arrive in version 5. An empty log loads every quest as available.
      const save = characterSaveV4Schema.parse(data);
      return {
        ...save,
        revision: 5 as const,
        gold: 0,
        quests: [],
        world: { bossDefeated: false, bossKills: 0 },
      };
    },
  },
  {
    fromVersion: 5,
    toVersion: 6,
    migrate(data) {
      // Version 6 saves the boss's respawn timer. A version 5 boss loads alive.
      const save = characterSaveV5Schema.parse(data);
      return {
        ...save,
        revision: 6 as const,
        world: { ...save.world, bossRespawnTicks: 0 },
      };
    },
  },
  {
    fromVersion: 6,
    toVersion: 7,
    migrate(data) {
      // Version 7 adds the class (a version 6 character is classless) and ground items.
      const save = characterSaveV6Schema.parse(data);
      return {
        ...save,
        revision: 7 as const,
        class: null,
        classChoicePending: false,
        ground: [],
      };
    },
  },
  {
    fromVersion: 7,
    toVersion: 8,
    migrate(data) {
      // Version 8 adds mana (a version 7 character loads with a full bar) and
      // the time left on each skill cooldown (none).
      const save = characterSaveV7Schema.parse(data);
      return { ...save, revision: 8 as const, mana: SAVE_LIMITS.mana, skillCooldowns: {} };
    },
  },
  {
    fromVersion: 8,
    toVersion: 9,
    migrate(data) {
      // Version 9 (M7, three slots) adds the save time shown on the title
      // screen (unknown until the next write) and the time played (from zero).
      const save = characterSaveV8Schema.parse(data);
      return { ...save, revision: 9 as const, savedAt: null, playTicks: 0 };
    },
  },
  {
    fromVersion: 9,
    toVersion: 10,
    migrate(data) {
      // Version 10 (M9) adds mounts. A version 9 character owns no mount.
      const save = characterSaveV9Schema.parse(data);
      return { ...save, revision: 10 as const, mountGrade: null, mounted: false };
    },
  },
  {
    fromVersion: 10,
    toVersion: 11,
    migrate(data) {
      // Version 11 (M10) adds the hidden dungeon. A version 10 character has not opened it.
      const save = characterSaveV10Schema.parse(data);
      if (
        save.zoneId === 'hidden-dungeon' ||
        save.ground.some((d) => d.zoneId === 'hidden-dungeon')
      ) {
        throw new Error('version 10 save refers to the hidden dungeon');
      }
      return { ...save, revision: 11 as const, hiddenDungeonOpen: false };
    },
  },
];

export type CharacterLoad =
  | { kind: 'empty' }
  | { kind: 'ready'; save: CharacterSave; repaired: boolean }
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
    if (store.loadChecked) {
      const checked = await store.loadChecked(slotId);
      if (checked == null) return { kind: 'empty' };
      return { kind: 'ready', save: checked.data, repaired: checked.repaired };
    }
    const save = await store.load(slotId);
    if (save == null) return { kind: 'empty' };
    return { kind: 'ready', save, repaired: false };
  } catch (error) {
    if (error instanceof NewerSaveError) return { kind: 'newer', version: error.version };
    console.warn('Save is corrupt. Starting a fresh character.', error);
    return { kind: 'corrupt' };
  }
}
