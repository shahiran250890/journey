import type { Vec } from '../world/types.ts';
import { addItem, bagCount, equipItem, removeItem, unequipItem } from './inventory.ts';
import {
  colorHexToNumber,
  dropAnnouncement,
  emptyGearMods,
  gearModsFrom,
  makeItem,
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

export interface LootSlice {
  zoneId: string;
  items: ItemInstance[];
  equipment: Equipment;
  ground: GroundItem[];
  notices: LootNotice[];
  gear: GearMods;
}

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

  private readonly rules: LootRules;
  private readonly rng: SeededRng;

  constructor(rules: LootRules, rng: SeededRng) {
    this.rules = rules;
    this.rng = rng;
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
      const item = rollDrop({
        rules: this.rules,
        rng: this.rng,
        monsterId: kill.kind,
        luk,
        multiplier: this.dropRateMultiplier,
        forcedRarity: this.forcedRarity,
        nextId: () => this.nextItemId(),
      });
      if (!item) continue;
      this.placeGround(slice, tick, kill.zoneId, { x: kill.x, y: kill.y }, item);
      this.announce(slice, tick, dropAnnouncement(kill.name, item), item.rarity);
    }
  }

  grantRoll(slice: LootSlice, tick: number, player: Vec, luk: number): void {
    const tables = Object.keys(this.rules.drops);
    const monsterId = tables[this.rng.nextInt(0, tables.length)];
    if (!monsterId) throw new Error('no drop tables');
    const item = rollDrop({
      rules: this.rules,
      rng: this.rng,
      monsterId,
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
    this.placeGround(slice, tick, slice.zoneId, player, item);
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
    const next = removeItem({ items: slice.items, equipment: slice.equipment }, instanceId);
    slice.items = next.items;
    slice.equipment = next.equipment;
    const length = Math.hypot(facing.x, facing.y);
    const step = length > 1e-6 ? this.rules.dropOffset / length : this.rules.dropOffset;
    const point = {
      x: player.x + (length > 1e-6 ? facing.x * step : this.rules.dropOffset),
      y: player.y + (length > 1e-6 ? facing.y * step : 0),
    };
    this.placeGround(slice, tick, slice.zoneId, point, item);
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
    slice.items = data.items.map((item) => ({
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
      this.placeGround(slice, tick, slice.zoneId, player, item);
      this.announce(slice, tick, 'Inventory full', 'info');
      return;
    }
    slice.items = added.items;
    slice.equipment = added.equipment;
    this.announce(slice, tick, `${source}: ${rarityLabel(item.rarity)} ${item.name}`, item.rarity);
  }

  private placeGround(
    slice: LootSlice,
    tick: number,
    zoneId: string,
    point: Vec,
    item: ItemInstance,
  ): void {
    const showLabel = showGroundLabel(item.rarity, this.rules.labelMinRarity);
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
