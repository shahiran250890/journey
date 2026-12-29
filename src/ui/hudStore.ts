import type { Stats } from '../core/progression.ts';

export interface HudItemLine {
  stat: string;
  amount: number;
  source: string;
}

export interface HudItem {
  instanceId: string;
  name: string;
  slot: string;
  rarity: string;
  color: string;
  lines: HudItemLine[];
  passive: string | null;
  equipped: boolean;
}

export interface HudNotice {
  id: number;
  text: string;
  rarity: string;
}

export interface HudState {
  hp: number;
  maxHp: number;
  /** Mana for class skills (from INT). Shown whole. */
  mana: number;
  maxMana: number;
  alive: boolean;
  style: 'melee' | 'magic' | 'ranged';
  tick: number;
  godMode: boolean;
  meleeReady: number;
  magicReady: number;
  rangedReady: number;
  dodgeReady: number;
  level: number;
  xpIntoLevel: number;
  xpForNext: number;
  atCap: boolean;
  unspent: number;
  stats: Stats;
  gearStats: Stats;
  items: HudItem[];
  capacity: number;
  notices: HudNotice[];
  lootSig: string;
  critChanceBonus: number;
  critMultiplierBonus: number;
  lifesteal: number;
  healOnKillBonus: number;
  moveSpeedMultiplier: number;
  /** M9: best owned mount grade, or null. */
  mountGrade: string | null;
  /** M9: the best owned mount's name and stat bonus (zeros with no mount). */
  mountName: string | null;
  mountStats: Stats;
  /** M9: riding now. */
  mounted: boolean;
  /** M9: riding is not allowed in the current zone (a dungeon). */
  mountBlockedHere: boolean;
  /** M9: current move speed multiplier, mount and Wind Charm together. */
  currentSpeedMultiplier: number;
}

const listeners = new Set<() => void>();

const STARTING_STATS: Stats = { STR: 10, AGI: 10, INT: 10, VIT: 10, DEX: 10, LUK: 10 };

let state: HudState = {
  hp: 0,
  maxHp: 0,
  mana: 0,
  maxMana: 0,
  alive: true,
  style: 'melee',
  tick: 0,
  godMode: false,
  meleeReady: 0,
  magicReady: 0,
  rangedReady: 0,
  dodgeReady: 0,
  level: 1,
  xpIntoLevel: 0,
  xpForNext: 0,
  atCap: false,
  unspent: 0,
  stats: { ...STARTING_STATS },
  gearStats: { STR: 0, AGI: 0, INT: 0, VIT: 0, DEX: 0, LUK: 0 },
  items: [],
  capacity: 20,
  notices: [],
  lootSig: '',
  critChanceBonus: 0,
  critMultiplierBonus: 0,
  lifesteal: 0,
  healOnKillBonus: 0,
  moveSpeedMultiplier: 1,
  mountGrade: null,
  mountName: null,
  mountStats: { STR: 0, AGI: 0, INT: 0, VIT: 0, DEX: 0, LUK: 0 },
  mounted: false,
  mountBlockedHere: false,
  currentSpeedMultiplier: 1,
};

export function getHudState(): HudState {
  return state;
}

export function subscribeHud(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function patchHud(patch: Partial<HudState>): void {
  const next = { ...state, ...patch };
  if (
    next.hp === state.hp &&
    next.maxHp === state.maxHp &&
    next.mana === state.mana &&
    next.maxMana === state.maxMana &&
    next.alive === state.alive &&
    next.style === state.style &&
    next.tick === state.tick &&
    next.godMode === state.godMode &&
    next.meleeReady === state.meleeReady &&
    next.magicReady === state.magicReady &&
    next.rangedReady === state.rangedReady &&
    next.dodgeReady === state.dodgeReady &&
    next.level === state.level &&
    next.xpIntoLevel === state.xpIntoLevel &&
    next.xpForNext === state.xpForNext &&
    next.atCap === state.atCap &&
    next.unspent === state.unspent &&
    next.stats.STR === state.stats.STR &&
    next.stats.AGI === state.stats.AGI &&
    next.stats.INT === state.stats.INT &&
    next.stats.VIT === state.stats.VIT &&
    next.stats.DEX === state.stats.DEX &&
    next.stats.LUK === state.stats.LUK &&
    next.lootSig === state.lootSig &&
    next.gearStats.STR === state.gearStats.STR &&
    next.gearStats.AGI === state.gearStats.AGI &&
    next.gearStats.INT === state.gearStats.INT &&
    next.gearStats.VIT === state.gearStats.VIT &&
    next.gearStats.DEX === state.gearStats.DEX &&
    next.gearStats.LUK === state.gearStats.LUK &&
    next.capacity === state.capacity &&
    next.critChanceBonus === state.critChanceBonus &&
    next.critMultiplierBonus === state.critMultiplierBonus &&
    next.lifesteal === state.lifesteal &&
    next.healOnKillBonus === state.healOnKillBonus &&
    next.moveSpeedMultiplier === state.moveSpeedMultiplier
  ) {
    return;
  }
  state = next;
  for (const listener of listeners) listener();
}
