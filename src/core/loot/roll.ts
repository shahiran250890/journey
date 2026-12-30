import type { ContentBundle } from '../content/load.ts';
import { STAT_IDS, zeroStats, type StatId } from '../progression.ts';
import { rollRarity } from '../rarity.ts';
import type { SeededRng } from '../rng.ts';
import {
  rarityAtLeast,
  rarityLabel,
  type ArtifactDef,
  type EquipSlot,
  type GearMods,
  type ItemBaseDef,
  type ItemInstance,
  type ItemPassive,
  type LootRules,
  type RarityId,
  GEAR_LIMITS,
  clampTo,
} from './types.ts';

const NOTICE_TICKS = 80;

export function lootRulesFromContent(content: ContentBundle): LootRules {
  const loot = content.loot;
  const artifacts: ArtifactDef[] = content.artifacts.catalog.items.map((item) => ({
    id: item.id,
    name: item.name,
    passive: passiveFromCatalog(item),
  }));
  return {
    capacity: loot.inventoryCapacity,
    pickupRadius: loot.pickupRadius,
    dropOffset: loot.dropOffset,
    dropLifetimeTicks: loot.dropLifetimeTicks,
    noticeTicks: NOTICE_TICKS,
    lukBaseline: loot.lukBaseline,
    lukDropChancePerPoint: loot.lukDropChancePerPoint,
    lukRarityShiftPerPoint: loot.lukRarityShiftPerPoint,
    affixAmount: loot.affixAmount,
    affixStats: loot.affixStats,
    artifactDropChance: loot.artifactDropChance,
    labelMinRarity: loot.groundLabelMinRarity,
    multipliers: loot.rarityMultipliers,
    affixLines: loot.affixLines,
    colors: loot.colors,
    bases: loot.bases,
    drops: loot.drops,
    artifacts,
    rarityTiers: content.rarity.tiers.map((tier) => ({
      id: tier.id,
      weight: tier.weight,
    })),
    ...(content.hiddenDungeon
      ? {
          zoneRarityTiers: {
            [content.hiddenDungeon.zone.id]: content.hiddenDungeon.rarity.map((tier) => ({
              id: tier.id,
              weight: tier.weight,
            })),
          },
        }
      : {}),
    classChangeId: loot.classChange.id,
    classChangeName: loot.classChange.name,
    classChangeEnabled: loot.classChange.enabled,
    classChangeMinRarity: loot.classChange.minRarity,
    classChangeBossChance: content.rules.classChange.bossDropChanceOutOf10000,
    bossLoot: {
      'dungeon-boss': {
        items: loot.bossLoot['dungeon-boss'].items,
        minRarity: loot.bossLoot['dungeon-boss'].minRarity,
        artifactChance: loot.bossLoot['dungeon-boss'].artifactChance,
        bases: loot.bossLoot['dungeon-boss'].bases,
      },
    },
  };
}

export function passiveFromCatalog(
  item: ContentBundle['artifacts']['catalog']['items'][number],
): ItemPassive {
  switch (item.passive) {
    case 'crit-chance':
      return { kind: 'crit-chance', critChanceBonus: item.critChanceBonus };
    case 'heal-on-kill':
      return { kind: 'heal-on-kill', healOnKill: item.healOnKill };
    case 'lifesteal':
      return { kind: 'lifesteal', lifesteal: item.lifesteal };
    case 'move-speed':
      return { kind: 'move-speed', moveSpeedMultiplier: item.moveSpeedMultiplier };
    case 'crit-damage':
      return { kind: 'crit-damage', critMultiplierBonus: item.critMultiplierBonus };
  }
}

/** Chance a kill drops something. The table value is the chance at `lukBaseline`. */
export function dropChanceFor(
  rules: LootRules,
  monsterId: string,
  luk: number,
  multiplier: number,
): number {
  const entry = rules.drops[monsterId];
  if (!entry) return 0;
  const luck = Math.max(0, luk - rules.lukBaseline) * rules.lukDropChancePerPoint;
  const chance = (entry.chance + luck) * multiplier;
  if (!Number.isFinite(chance)) return 0;
  return Math.min(1, Math.max(0, chance));
}

/**
 * Shifts weight off Common toward the other tiers in proportion to their approved
 * weights. At or below the baseline the approved table is unchanged.
 */
export function rarityTiersForLuk(
  tiers: readonly { id: string; weight: number }[],
  luk: number,
  shiftPerPoint: number,
  baseline: number,
): { id: string; weight: number }[] {
  const copy = tiers.map((tier) => ({ id: tier.id, weight: tier.weight }));
  const steps = Math.max(0, luk - baseline);
  if (steps <= 0 || shiftPerPoint <= 0) return copy;
  const common = copy.find((tier) => tier.id === 'common');
  if (!common) return copy;
  const scale = copy.reduce((sum, tier) => sum + tier.weight, 0);
  const moved = Math.min(common.weight - 1, Math.round(steps * shiftPerPoint * scale));
  if (moved <= 0) return copy;
  const rest = copy.filter((tier) => tier !== common);
  const restWeight = rest.reduce((sum, tier) => sum + tier.weight, 0);
  if (restWeight <= 0) return copy;
  common.weight -= moved;
  let assigned = 0;
  const original = rest.map((tier) => tier.weight);
  rest.forEach((tier, index) => {
    const share =
      index === rest.length - 1
        ? moved - assigned
        : Math.floor((moved * (original[index] ?? 0)) / restWeight);
    tier.weight += share;
    assigned += share;
  });
  return copy;
}

export function colorHexToNumber(hex: string): number {
  return Number.parseInt(hex.slice(1), 16);
}

export function scaleFlat(base: number, multiplier: number): number {
  return Math.round(base * multiplier * 10000) / 10000;
}

export function scaleMoveSpeed(baseMultiplier: number, rarityMultiplier: number): number {
  return Math.round((1 + (baseMultiplier - 1) * rarityMultiplier) * 10000) / 10000;
}

export function scalePassive(passive: ItemPassive, multiplier: number): ItemPassive {
  switch (passive.kind) {
    case 'crit-chance':
      return {
        kind: 'crit-chance',
        critChanceBonus: scaleFlat(passive.critChanceBonus, multiplier),
      };
    case 'heal-on-kill':
      return {
        kind: 'heal-on-kill',
        healOnKill: Math.max(1, Math.round(passive.healOnKill * multiplier)),
      };
    case 'lifesteal':
      return { kind: 'lifesteal', lifesteal: scaleFlat(passive.lifesteal, multiplier) };
    case 'move-speed':
      return {
        kind: 'move-speed',
        moveSpeedMultiplier: scaleMoveSpeed(passive.moveSpeedMultiplier, multiplier),
      };
    case 'crit-damage':
      return {
        kind: 'crit-damage',
        critMultiplierBonus: scaleFlat(passive.critMultiplierBonus, multiplier),
      };
  }
}

export function createGearItem(options: {
  instanceId: string;
  base: ItemBaseDef;
  rarity: RarityId;
  rules: LootRules;
  rng: SeededRng;
}): ItemInstance {
  const multiplier = options.rules.multipliers[options.rarity];
  const lines: ItemInstance['lines'] = [];
  for (const stat of STAT_IDS) {
    const base = options.base.stats[stat];
    if (!base) continue;
    lines.push({
      stat,
      amount: Math.max(1, Math.round(base * multiplier)),
      source: 'base',
    });
  }
  const pool = options.rules.affixStats;
  const count = options.rules.affixLines[options.rarity];
  for (let index = 0; index < count; index += 1) {
    const stat = pool[options.rng.nextInt(0, pool.length)];
    if (!stat) throw new Error('affix pool is empty');
    lines.push({ stat, amount: options.rules.affixAmount, source: 'affix' });
  }
  return {
    instanceId: options.instanceId,
    baseId: options.base.id,
    name: options.base.name,
    slot: options.base.slot,
    rarity: options.rarity,
    color: options.rules.colors[options.rarity],
    lines,
    passive: null,
  };
}

export function createArtifactItem(options: {
  instanceId: string;
  artifact: ArtifactDef;
  rarity: RarityId;
  rules: LootRules;
}): ItemInstance {
  return {
    instanceId: options.instanceId,
    baseId: options.artifact.id,
    name: options.artifact.name,
    slot: 'artifact',
    rarity: options.rarity,
    color: options.rules.colors[options.rarity],
    lines: [],
    passive: scalePassive(options.artifact.passive, options.rules.multipliers[options.rarity]),
  };
}

export interface DropRollInput {
  rules: LootRules;
  rng: SeededRng;
  monsterId: string;
  luk: number;
  multiplier: number;
  forcedRarity: RarityId | null;
  nextId: () => string;
  /** Skip the chance roll and always build an item when the monster has a table. */
  guarantee?: boolean;
  /** Zone of the kill; selects a zone rarity table when there is one. */
  zoneId?: string;
}

/** One kill's loot roll. Ordinary monsters never drop Class Change (approved). */
export function rollDrop(input: DropRollInput): ItemInstance | null {
  const entry = input.rules.drops[input.monsterId];
  if (!entry) return null;
  if (!input.guarantee) {
    const chance = dropChanceFor(input.rules, input.monsterId, input.luk, input.multiplier);
    if (input.rng.next() >= chance) return null;
  }
  const rarity =
    input.forcedRarity ?? rollLootRarity(input.rules, input.rng, input.luk, input.zoneId);
  if (input.rng.next() < input.rules.artifactDropChance) {
    const artifact = input.rules.artifacts[input.rng.nextInt(0, input.rules.artifacts.length)];
    if (!artifact) throw new Error('artifact catalog is empty');
    return createArtifactItem({
      instanceId: input.nextId(),
      artifact,
      rarity,
      rules: input.rules,
    });
  }
  const baseId = entry.bases[input.rng.nextInt(0, entry.bases.length)];
  if (baseId === input.rules.classChangeId) return null;
  const base = input.rules.bases.find((candidate) => candidate.id === baseId);
  if (!base) throw new Error(`unknown drop base ${baseId ?? ''}`);
  return createGearItem({
    instanceId: input.nextId(),
    base,
    rarity,
    rules: input.rules,
    rng: input.rng,
  });
}

/**
 * A boss kill: `items` guaranteed drops. Each rolls the approved rarity
 * weights (with the LUK shift) and is raised to the table's floor. A forced
 * debug rarity wins. Then Class Change has its approved chance (5%), at
 * Epic or above: the rarity roll is raised to Epic and a forced rarity is too.
 */
export function rollBossLoot(input: {
  rules: LootRules;
  rng: SeededRng;
  bossId: string;
  luk: number;
  forcedRarity: RarityId | null;
  nextId: () => string;
}): ItemInstance[] {
  const table = input.rules.bossLoot[input.bossId];
  if (!table) return [];
  const items: ItemInstance[] = [];
  for (let index = 0; index < table.items; index += 1) {
    const rolled = input.forcedRarity ?? rollLootRarity(input.rules, input.rng, input.luk);
    const rarity =
      input.forcedRarity ?? (rarityAtLeast(rolled, table.minRarity) ? rolled : table.minRarity);
    if (input.rng.next() < table.artifactChance && input.rules.artifacts.length > 0) {
      const artifact = input.rules.artifacts[input.rng.nextInt(0, input.rules.artifacts.length)];
      if (!artifact) throw new Error('artifact catalog is empty');
      items.push(
        createArtifactItem({ instanceId: input.nextId(), artifact, rarity, rules: input.rules }),
      );
      continue;
    }
    const baseId = table.bases[input.rng.nextInt(0, table.bases.length)];
    const base = input.rules.bases.find((candidate) => candidate.id === baseId);
    if (!base) throw new Error(`unknown boss drop base ${baseId ?? ''}`);
    items.push(
      createGearItem({
        instanceId: input.nextId(),
        base,
        rarity,
        rules: input.rules,
        rng: input.rng,
      }),
    );
  }
  if (
    input.rules.classChangeEnabled &&
    input.rng.nextInt(0, 10000) < input.rules.classChangeBossChance
  ) {
    const rolled = input.forcedRarity ?? rollLootRarity(input.rules, input.rng, input.luk);
    items.push(
      createClassChangeItem(
        input.rules,
        input.nextId(),
        rarityAtLeast(rolled, input.rules.classChangeMinRarity)
          ? rolled
          : input.rules.classChangeMinRarity,
      ),
    );
  }
  return items;
}

/** The Class Change consumable: no stat lines, no passive, never worn. */
export function createClassChangeItem(
  rules: LootRules,
  instanceId: string,
  rarity: RarityId,
): ItemInstance {
  const floored = rarityAtLeast(rarity, rules.classChangeMinRarity)
    ? rarity
    : rules.classChangeMinRarity;
  return {
    instanceId,
    baseId: rules.classChangeId,
    name: rules.classChangeName,
    slot: 'consumable',
    rarity: floored,
    color: rules.colors[floored],
    lines: [],
    passive: null,
  };
}

export function isClassChangeItem(rules: LootRules, item: ItemInstance): boolean {
  return item.slot === 'consumable' && item.baseId === rules.classChangeId;
}

export function rarityTiersForZone(
  rules: LootRules,
  zoneId: string | undefined,
): readonly { id: RarityId; weight: number }[] {
  return (zoneId !== undefined ? rules.zoneRarityTiers?.[zoneId] : undefined) ?? rules.rarityTiers;
}

export function rollLootRarity(
  rules: LootRules,
  rng: SeededRng,
  luk: number,
  zoneId?: string,
): RarityId {
  const tiers = rarityTiersForLuk(
    rarityTiersForZone(rules, zoneId),
    luk,
    rules.lukRarityShiftPerPoint,
    rules.lukBaseline,
  );
  const rolled = rollRarity(rng, tiers);
  if (!isKnownRarity(rolled)) throw new Error(`unknown rarity ${rolled}`);
  return rolled;
}

export function makeItem(options: {
  rules: LootRules;
  rng: SeededRng;
  rarity: RarityId;
  slot: EquipSlot;
  baseId: string | undefined;
  nextId: () => string;
}): ItemInstance {
  if (options.slot === 'artifact') {
    const artifact = options.baseId
      ? options.rules.artifacts.find((candidate) => candidate.id === options.baseId)
      : options.rules.artifacts[options.rng.nextInt(0, options.rules.artifacts.length)];
    if (!artifact) throw new Error('unknown artifact');
    return createArtifactItem({
      instanceId: options.nextId(),
      artifact,
      rarity: options.rarity,
      rules: options.rules,
    });
  }
  const matches = options.rules.bases.filter((base) => base.slot === options.slot);
  const base = options.baseId
    ? matches.find((candidate) => candidate.id === options.baseId)
    : matches[options.rng.nextInt(0, matches.length)];
  if (!base) throw new Error('unknown item base');
  if (base.id === options.rules.classChangeId) throw new Error('class change is not a drop');
  return createGearItem({
    instanceId: options.nextId(),
    base,
    rarity: options.rarity,
    rules: options.rules,
    rng: options.rng,
  });
}

export function gearModsFrom(
  items: readonly ItemInstance[],
  equipment: Readonly<Record<EquipSlot, string | null>>,
): GearMods {
  const stats = zeroStats();
  let critChanceBonus = 0;
  let critMultiplierBonus = 0;
  let lifesteal = 0;
  let healOnKillBonus = 0;
  let moveSpeedMultiplier = 1;
  for (const slot of Object.keys(equipment) as EquipSlot[]) {
    const id = equipment[slot];
    if (!id) continue;
    const item = items.find((candidate) => candidate.instanceId === id);
    if (!item) continue;
    for (const line of item.lines) stats[line.stat] += line.amount;
    if (slot !== 'artifact' || !item.passive) continue;
    switch (item.passive.kind) {
      case 'crit-chance':
        critChanceBonus += item.passive.critChanceBonus;
        break;
      case 'heal-on-kill':
        healOnKillBonus += item.passive.healOnKill;
        break;
      case 'lifesteal':
        lifesteal += item.passive.lifesteal;
        break;
      case 'move-speed':
        moveSpeedMultiplier *= item.passive.moveSpeedMultiplier;
        break;
      case 'crit-damage':
        critMultiplierBonus += item.passive.critMultiplierBonus;
        break;
    }
  }
  return {
    stats,
    critChanceBonus: clampTo(critChanceBonus, GEAR_LIMITS.critChanceBonus),
    critMultiplierBonus: clampTo(critMultiplierBonus, GEAR_LIMITS.critMultiplierBonus),
    lifesteal: clampTo(lifesteal, GEAR_LIMITS.lifesteal),
    healOnKillBonus: clampTo(healOnKillBonus, GEAR_LIMITS.healOnKill),
    moveSpeedMultiplier: clampTo(moveSpeedMultiplier, GEAR_LIMITS.moveSpeedMultiplier),
  };
}

export function emptyGearMods(): GearMods {
  return {
    stats: zeroStats(),
    critChanceBonus: 0,
    critMultiplierBonus: 0,
    lifesteal: 0,
    healOnKillBonus: 0,
    moveSpeedMultiplier: 1,
  };
}

export function lineTotal(item: ItemInstance, stat?: StatId): number {
  return item.lines.reduce(
    (sum, line) => (stat && line.stat !== stat ? sum : sum + line.amount),
    0,
  );
}

export function passiveText(passive: ItemPassive): string {
  switch (passive.kind) {
    case 'crit-chance':
      return `Crit chance +${percent(passive.critChanceBonus)}`;
    case 'heal-on-kill':
      return `Heal ${passive.healOnKill} on kill`;
    case 'lifesteal':
      return `Lifesteal ${percent(passive.lifesteal)} of damage dealt`;
    case 'move-speed':
      return `Move speed +${percent(passive.moveSpeedMultiplier - 1)}`;
    case 'crit-damage':
      return `Crit damage +${percent(passive.critMultiplierBonus)}`;
  }
}

export function dropAnnouncement(monsterName: string, item: ItemInstance): string {
  return `${monsterName} dropped ${rarityLabel(item.rarity)} ${item.name}`;
}

export function showGroundLabel(rarity: RarityId, minimum: RarityId): boolean {
  return rarityAtLeast(rarity, minimum);
}

function percent(value: number): string {
  const shown = Math.round(value * 1000) / 10;
  return `${shown}%`;
}

function isKnownRarity(value: string): value is RarityId {
  return (
    value === 'common' ||
    value === 'rare' ||
    value === 'epic' ||
    value === 'legendary' ||
    value === 'mythical' ||
    value === 'unique'
  );
}
