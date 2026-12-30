import type { Vec } from '../world/types.ts';
import { addItem, bagCount, equipItem, removeItem, unequipItem } from './inventory.ts';
import {
  colorHexToNumber,
  createClassChangeItem,
  dropAnnouncement,
  emptyGearMods,
  gearModsFrom,
  isClassChangeItem,
  makeItem,
  rollBossLoot,
  rollDrop,
  showGroundLabel,
} from './roll.ts';
import {
  emptyEquipment,
  rarityLabel,
  type EquipSlot,
  type Equipment,
  type GearMods,
  type GroundItem,
  type ItemInstance,
  type LootNotice,
  type LootRules,
  type RarityId,
} from './types.ts';
import type { SeededRng } from '../rng.ts';

const BOSS_DROP_SPREAD = 1.1;

/**
 * Live ground items, and so also the most a save keeps. A new drop past this
 * makes the oldest one fade (a Class Change is kept over gear), with a notice.
 */
export const SAVED_GROUND_LIMIT = 64;
export const GROUND_LIMIT = SAVED_GROUND_LIMIT;

/** A ground item as it is saved: where it lies and how long it has left. */
export interface SavedGroundItem {
  zoneId: string;
  x: number;
  y: number;
  item: ItemInstance;
  ticksLeft: number;
}

export interface LootSlice {
  zoneId: string;
  items: ItemInstance[];
  equipment: Equipment;
  ground: GroundItem[];
  notices: LootNotice[];
  gear: GearMods;
}

/**
 * Moves a drop point onto open ground the player can walk to from `from`.
 * The simulation supplies one that knows the zone's blockers.
 */
export type DropPlacer = (zoneId: string, from: Vec, to: Vec) => Vec;

export interface KillSite {
  kind: string;
  name: string;
  x: number;
  y: number;
  zoneId: string;
}

/** Inventory, ground drops, and the gear snapshot combat reads. */
export class LootSession {
  private serial = 1;
  private noticeSerial = 1;
  private fullNoticeUntil = 0;
  dropRateMultiplier = 1;
  forcedRarity: RarityId | null = null;
  private placer: DropPlacer | null = null;

  private readonly rules: LootRules;
  private readonly rng: SeededRng;

  constructor(rules: LootRules, rng: SeededRng) {
    this.rules = rules;
    this.rng = rng;
  }

  getRules(): LootRules {
    return this.rules;
  }

  setPlacer(placer: DropPlacer | null): void {
    this.placer = placer;
  }

  get capacity(): number {
    return this.rules.capacity;
  }

  refreshGear(slice: LootSlice): void {
    slice.gear = gearModsFrom(slice.items, slice.equipment);
  }

  setDropRate(multiplier: number): void {
    if (!Number.isFinite(multiplier) || multiplier < 0 || multiplier > 1000) {
      throw new Error('drop rate multiplier must be from 0 to 1000');
    }
    this.dropRateMultiplier = multiplier;
  }

  setForcedRarity(rarity: RarityId | null): void {
    this.forcedRarity = rarity;
  }

  onKills(slice: LootSlice, tick: number, kills: readonly KillSite[], luk: number): void {
    for (const kill of kills) {
      if (this.rules.bossLoot[kill.kind]) {
        this.onBossKill(slice, tick, kill, luk);
        continue;
      }
      const item = rollDrop({
        rules: this.rules,
        rng: this.rng,
        monsterId: kill.kind,
        zoneId: kill.zoneId,
        luk,
        multiplier: this.dropRateMultiplier,
        forcedRarity: this.forcedRarity,
        nextId: () => this.nextItemId(),
      });
      if (!item) continue;
      const site = { x: kill.x, y: kill.y };
      this.placeGround(slice, tick, kill.zoneId, this.place(kill.zoneId, site, site), item);
      this.announce(slice, tick, dropAnnouncement(kill.name, item), item.rarity);
    }
  }

  /** Boss drops fan out around the body so each lands on its own open spot. */
  private onBossKill(slice: LootSlice, tick: number, kill: KillSite, luk: number): void {
    const items = rollBossLoot({
      rules: this.rules,
      rng: this.rng,
      bossId: kill.kind,
      luk,
      forcedRarity: this.forcedRarity,
      nextId: () => this.nextItemId(),
    });
    const site = { x: kill.x, y: kill.y };
    items.forEach((item, index) => {
      const angle = (index / Math.max(1, items.length)) * Math.PI * 2 + Math.PI / 4;
      const target = {
        x: site.x + Math.cos(angle) * BOSS_DROP_SPREAD,
        y: site.y + Math.sin(angle) * BOSS_DROP_SPREAD,
      };
      this.placeGround(slice, tick, kill.zoneId, this.place(kill.zoneId, site, target), item);
      this.announce(slice, tick, dropAnnouncement(kill.name, item), item.rarity);
    });
  }

  /** A quest reward item: straight into the bag, or at the player's feet if it is full. */
  grantRewardItem(
    slice: LootSlice,
    tick: number,
    player: Vec,
    rarity: RarityId,
    slot: EquipSlot,
  ): void {
    const item = makeItem({
      rules: this.rules,
      rng: this.rng,
      rarity,
      slot,
      baseId: undefined,
      nextId: () => this.nextItemId(),
    });
    this.giveOrDrop(slice, tick, player, item, 'Quest reward');
  }

  /** The town quest's Class Change: into the bag (the turn-in already checked for room). */
  grantClassChange(slice: LootSlice, tick: number, player: Vec, rarity: RarityId): void {
    const item = createClassChangeItem(this.rules, this.nextItemId(), rarity);
    this.giveOrDrop(slice, tick, player, item, 'Quest reward');
  }

  /** Debug: a Class Change item on the ground at the player's feet. */
  spawnClassChange(slice: LootSlice, tick: number, player: Vec, rarity: RarityId): void {
    const item = createClassChangeItem(this.rules, this.nextItemId(), rarity);
    this.placeGround(slice, tick, slice.zoneId, this.place(slice.zoneId, player, player), item);
  }

  /** Removes a used consumable from the bag. */
  consume(slice: LootSlice, instanceId: string): void {
    const next = removeItem({ items: slice.items, equipment: slice.equipment }, instanceId);
    slice.items = next.items;
    slice.equipment = next.equipment;
  }

  /** Ground items for a save, newest last, each with its remaining lifetime. */
  groundForSave(slice: LootSlice, tick: number): SavedGroundItem[] {
    const life = this.rules.dropLifetimeTicks;
    return slice.ground
      .map((drop) => ({
        zoneId: drop.zoneId,
        x: drop.x,
        y: drop.y,
        item: structuredClone(drop.item),
        ticksLeft: Math.max(0, life - (tick - drop.spawnedTick)),
      }))
      .filter((drop) => drop.ticksLeft > 0)
      .slice(-SAVED_GROUND_LIMIT);
  }

  /**
   * Puts saved ground items back with the lifetime they had left. Call after
   * restore(): ids are taken from the restored item serial.
   */
  restoreGround(slice: LootSlice, saved: readonly SavedGroundItem[], tick: number): void {
    const life = this.rules.dropLifetimeTicks;
    for (const drop of saved.slice(-SAVED_GROUND_LIMIT)) {
      const left = Math.min(life, Math.max(1, Math.floor(drop.ticksLeft)));
      this.placeGround(slice, tick - (life - left), drop.zoneId, drop, structuredClone(drop.item));
    }
  }

  /** A coloured toast for a mount drop. */
  notifyRarity(slice: LootSlice, tick: number, text: string, rarity: RarityId): void {
    this.announce(slice, tick, text, rarity);
  }

  /** An info toast (quest progress, boss phase). */
  notify(slice: LootSlice, tick: number, text: string): void {
    this.announce(slice, tick, text, 'info');
  }

  grantRoll(slice: LootSlice, tick: number, player: Vec, luk: number): void {
    const tables = Object.keys(this.rules.drops);
    const monsterId = tables[this.rng.nextInt(0, tables.length)];
    if (!monsterId) throw new Error('no drop tables');
    const item = rollDrop({
      rules: this.rules,
      rng: this.rng,
      monsterId,
      zoneId: slice.zoneId,
      luk,
      multiplier: 1,
      forcedRarity: this.forcedRarity,
      nextId: () => this.nextItemId(),
      guarantee: true,
    });
    if (!item) return;
    this.giveOrDrop(slice, tick, player, item, 'Loot roll');
  }

  spawnAtPlayer(
    slice: LootSlice,
    tick: number,
    player: Vec,
    rarity: RarityId,
    slot: EquipSlot,
    baseId?: string,
  ): void {
    const item = makeItem({
      rules: this.rules,
      rng: this.rng,
      rarity,
      slot,
      baseId,
      nextId: () => this.nextItemId(),
    });
    this.placeGround(slice, tick, slice.zoneId, this.place(slice.zoneId, player, player), item);
  }

  pickup(slice: LootSlice, tick: number, player: Vec, alive: boolean): void {
    if (!alive) return;
    const radius = this.rules.pickupRadius;
    const remaining: GroundItem[] = [];
    for (const drop of slice.ground) {
      if (drop.zoneId !== slice.zoneId) {
        remaining.push(drop);
        continue;
      }
      const distance = Math.hypot(drop.x - player.x, drop.y - player.y);
      if (distance > radius) {
        remaining.push(drop);
        continue;
      }
      const added = addItem(
        { items: slice.items, equipment: slice.equipment },
        drop.item,
        this.rules.capacity,
      );
      if (added === 'full') {
        remaining.push(drop);
        if (tick >= this.fullNoticeUntil) {
          this.announce(slice, tick, 'Inventory full', 'info');
          this.fullNoticeUntil = tick + this.rules.noticeTicks;
        }
        continue;
      }
      slice.items = added.items;
      slice.equipment = added.equipment;
      this.announce(
        slice,
        tick,
        `Picked up ${rarityLabel(drop.item.rarity)} ${drop.item.name}`,
        drop.item.rarity,
      );
    }
    slice.ground = remaining;
  }

  equip(slice: LootSlice, instanceId: string): void {
    const next = equipItem({ items: slice.items, equipment: slice.equipment }, instanceId);
    slice.items = next.items;
    slice.equipment = next.equipment;
  }

  unequip(slice: LootSlice, slot: EquipSlot, tick: number): void {
    const next = unequipItem(
      { items: slice.items, equipment: slice.equipment },
      slot,
      this.rules.capacity,
    );
    if (next === 'full') {
      this.announce(slice, tick, 'Inventory full', 'info');
      return;
    }
    if (next === 'empty') return;
    slice.items = next.items;
    slice.equipment = next.equipment;
  }

  drop(slice: LootSlice, tick: number, instanceId: string, player: Vec, facing: Vec): void {
    const item = slice.items.find((candidate) => candidate.instanceId === instanceId);
    if (!item) throw new Error('unknown item');
    const spot = this.dropSpot(slice.zoneId, player, facing);
    if (!spot) {
      this.announce(slice, tick, 'No room to drop that here', 'info');
      return;
    }
    const next = removeItem({ items: slice.items, equipment: slice.equipment }, instanceId);
    slice.items = next.items;
    slice.equipment = next.equipment;
    this.placeGround(slice, tick, slice.zoneId, spot, item);
    this.announce(slice, tick, `Dropped ${rarityLabel(item.rarity)} ${item.name}`, item.rarity);
  }

  clear(slice: LootSlice): void {
    slice.items = [];
    slice.equipment = emptyEquipment();
  }

  expire(slice: LootSlice, tick: number): void {
    const life = this.rules.dropLifetimeTicks;
    slice.ground = slice.ground.filter((drop) => tick - drop.spawnedTick < life);
    const keep = tick - this.rules.noticeTicks;
    slice.notices = slice.notices.filter((notice) => notice.tick >= keep);
  }

  restore(
    slice: LootSlice,
    data: { items: ItemInstance[]; equipment: Equipment; nextItemSerial: number },
  ): void {
    const worn = new Set(Object.values(data.equipment).filter((id) => id !== null));
    let bagged = 0;
    // Worn items always come back; the bag keeps at most its capacity.
    const kept = data.items.filter((item) => {
      if (worn.has(item.instanceId)) return true;
      bagged += 1;
      return bagged <= this.rules.capacity;
    });
    slice.items = kept.map((item) => ({
      ...item,
      lines: item.lines.map((line) => ({ ...line })),
    }));
    slice.equipment = { ...data.equipment };
    slice.ground = [];
    slice.notices = [];
    this.serial = data.nextItemSerial;
    this.refreshGear(slice);
  }

  nextSerial(): number {
    return this.serial;
  }

  private giveOrDrop(
    slice: LootSlice,
    tick: number,
    player: Vec,
    item: ItemInstance,
    source: string,
  ): void {
    const added = addItem(
      { items: slice.items, equipment: slice.equipment },
      item,
      this.rules.capacity,
    );
    if (added === 'full') {
      this.placeGround(slice, tick, slice.zoneId, this.place(slice.zoneId, player, player), item);
      this.announce(slice, tick, 'Inventory full', 'info');
      return;
    }
    slice.items = added.items;
    slice.equipment = added.equipment;
    this.announce(slice, tick, `${source}: ${rarityLabel(item.rarity)} ${item.name}`, item.rarity);
  }

  /**
   * Where a bag drop lands: up to dropOffset ahead, stopping short of walls,
   * and far enough out that walking over it does not pick it straight back up.
   * Tries the facing first, then turns away from it. Null when boxed in.
   */
  private dropSpot(zoneId: string, player: Vec, facing: Vec): Vec | null {
    const length = Math.hypot(facing.x, facing.y);
    const base = length > 1e-6 ? Math.atan2(facing.y, facing.x) : 0;
    const minimum = this.rules.pickupRadius + 0.05;
    for (const turn of [0, 1, -1, 2, -2, 3, -3, 4]) {
      const angle = base + (turn * Math.PI) / 4;
      const target = {
        x: player.x + Math.cos(angle) * this.rules.dropOffset,
        y: player.y + Math.sin(angle) * this.rules.dropOffset,
      };
      const spot = this.place(zoneId, player, target);
      if (Math.hypot(spot.x - player.x, spot.y - player.y) > minimum) return spot;
    }
    return null;
  }

  private place(zoneId: string, from: Vec, to: Vec): Vec {
    if (!this.placer) return { x: to.x, y: to.y };
    return this.placer(zoneId, from, to);
  }

  private placeGround(
    slice: LootSlice,
    tick: number,
    zoneId: string,
    point: Vec,
    item: ItemInstance,
  ): void {
    const showLabel = showGroundLabel(item.rarity, this.rules.labelMinRarity);
    while (slice.ground.length >= GROUND_LIMIT) {
      const index = slice.ground.findIndex((drop) => !isClassChangeItem(this.rules, drop.item));
      const [gone] = slice.ground.splice(Math.max(0, index), 1);
      if (gone)
        this.announce(slice, tick, `Too many drops on the ground: ${gone.item.name} faded`, 'info');
    }
    slice.ground.push({
      id: `ground-${this.serial}`,
      zoneId,
      x: point.x,
      y: point.y,
      item,
      color: colorHexToNumber(this.rules.colors[item.rarity]),
      showLabel,
      spawnedTick: tick,
    });
    this.serial += 1;
  }

  private announce(
    slice: LootSlice,
    tick: number,
    text: string,
    rarity: LootNotice['rarity'],
  ): void {
    this.noticeSerial += 1;
    slice.notices.push({ id: this.noticeSerial, tick, text, rarity });
  }

  private nextItemId(): string {
    const id = `item-${this.serial}`;
    this.serial += 1;
    return id;
  }
}

export function freshLootSlice(): Pick<
  LootSlice,
  'items' | 'equipment' | 'ground' | 'notices' | 'gear'
> {
  return {
    items: [],
    equipment: emptyEquipment(),
    ground: [],
    notices: [],
    gear: emptyGearMods(),
  };
}

export function effectiveLuk(base: number, gear: GearMods): number {
  return base + gear.stats.LUK;
}

export function bagIsFull(slice: LootSlice, capacity: number): boolean {
  return bagCount(slice) >= capacity;
}
