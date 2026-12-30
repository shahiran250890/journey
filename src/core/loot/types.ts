import type { StatId, Stats } from '../progression.ts';

export const RARITY_IDS = ['common', 'rare', 'epic', 'legendary', 'mythical', 'unique'] as const;

export type RarityId = (typeof RARITY_IDS)[number];

export const GEAR_SLOTS = ['weapon', 'armour', 'helmet', 'boots', 'accessory'] as const;

export type GearSlot = (typeof GEAR_SLOTS)[number];

export const EQUIP_SLOTS = [...GEAR_SLOTS, 'artifact'] as const;

export type EquipSlot = (typeof EQUIP_SLOTS)[number];

export type Equipment = Record<EquipSlot, string | null>;

/** Bag items: gear and artifacts are worn; a consumable (Class Change) is used. */
export type ItemSlot = EquipSlot | 'consumable';

export interface ItemStatLine {
  stat: StatId;
  amount: number;
  source: 'base' | 'affix';
}

export type ItemPassive =
  | { kind: 'crit-chance'; critChanceBonus: number }
  | { kind: 'heal-on-kill'; healOnKill: number }
  | { kind: 'lifesteal'; lifesteal: number }
  | { kind: 'move-speed'; moveSpeedMultiplier: number }
  | { kind: 'crit-damage'; critMultiplierBonus: number };

export interface ItemInstance {
  instanceId: string;
  baseId: string;
  name: string;
  slot: ItemSlot;
  rarity: RarityId;
  color: string;
  lines: ItemStatLine[];
  passive: ItemPassive | null;
}

export interface GroundItem {
  id: string;
  zoneId: string;
  x: number;
  y: number;
  item: ItemInstance;
  color: number;
  showLabel: boolean;
  spawnedTick: number;
}

export interface LootNotice {
  id: number;
  tick: number;
  text: string;
  rarity: RarityId | 'info';
}

export interface GearMods {
  stats: Stats;
  critChanceBonus: number;
  critMultiplierBonus: number;
  lifesteal: number;
  healOnKillBonus: number;
  moveSpeedMultiplier: number;
}

export interface ItemBaseDef {
  id: string;
  name: string;
  slot: GearSlot;
  stats: Partial<Record<StatId, number>>;
}

export interface ArtifactDef {
  id: string;
  name: string;
  passive: ItemPassive;
}

export interface LootRules {
  capacity: number;
  pickupRadius: number;
  dropOffset: number;
  dropLifetimeTicks: number;
  noticeTicks: number;
  lukBaseline: number;
  lukDropChancePerPoint: number;
  lukRarityShiftPerPoint: number;
  affixAmount: number;
  affixStats: readonly StatId[];
  artifactDropChance: number;
  labelMinRarity: RarityId;
  multipliers: Record<RarityId, number>;
  affixLines: Record<RarityId, number>;
  colors: Record<RarityId, string>;
  bases: readonly ItemBaseDef[];
  drops: Readonly<Record<string, { chance: number; bases: readonly string[] }>>;
  artifacts: readonly ArtifactDef[];
  rarityTiers: readonly { id: RarityId; weight: number }[];
  /** M10: rarity tables for specific zones. Zones not listed use rarityTiers. */
  zoneRarityTiers?: Readonly<Record<string, readonly { id: RarityId; weight: number }[]>>;
  classChangeId: string;
  classChangeName: string;
  classChangeEnabled: boolean;
  /** Approved: Class Change is never Common or Rare. */
  classChangeMinRarity: RarityId;
  /** Approved boss-drop chance, out of 10000 (500 = 5%). */
  classChangeBossChance: number;
  /** Guaranteed boss drops, keyed by boss id. Ordinary drop chances do not apply. */
  bossLoot: Readonly<Record<string, BossLootTable>>;
}

export interface BossLootTable {
  items: number;
  /** Rolled rarities below this are raised to it. */
  minRarity: RarityId;
  artifactChance: number;
  bases: readonly string[];
}

/**
 * Sane limits for gear numbers. Saves are clamped into these on load and the
 * worn-gear totals are clamped again, so a hand-edited or corrupt save cannot
 * freeze the player (move speed near zero) or push crit past 100%.
 */
export const GEAR_LIMITS = {
  moveSpeedMultiplier: { min: 0.5, max: 2 },
  critChanceBonus: { min: 0, max: 1 },
  critMultiplierBonus: { min: 0, max: 5 },
  lifesteal: { min: 0, max: 1 },
  healOnKill: { min: 0, max: 500 },
  lineAmount: { min: 1, max: 100 },
  linesPerItem: 16,
  /** Hard ceiling on saved items. The bag itself is trimmed to capacity on restore. */
  savedItems: 256,
} as const;

export function clampTo(value: number, limits: { min: number; max: number }): number {
  if (Number.isNaN(value)) return limits.min;
  return Math.min(limits.max, Math.max(limits.min, value));
}

export function emptyEquipment(): Equipment {
  return {
    weapon: null,
    armour: null,
    helmet: null,
    boots: null,
    accessory: null,
    artifact: null,
  };
}

export function isRarityId(value: string): value is RarityId {
  return (RARITY_IDS as readonly string[]).includes(value);
}

export function isEquipSlot(value: string): value is EquipSlot {
  return (EQUIP_SLOTS as readonly string[]).includes(value);
}

export function rarityRank(rarity: RarityId): number {
  return RARITY_IDS.indexOf(rarity);
}

export function rarityAtLeast(rarity: RarityId, minimum: RarityId): boolean {
  return rarityRank(rarity) >= rarityRank(minimum);
}

export function rarityLabel(rarity: RarityId): string {
  return rarity.charAt(0).toUpperCase() + rarity.slice(1);
}
