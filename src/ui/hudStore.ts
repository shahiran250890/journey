import type { Stats } from '../core/progression.ts';

export interface HudState {
  hp: number;
  maxHp: number;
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
}

const listeners = new Set<() => void>();

const STARTING_STATS: Stats = { STR: 10, AGI: 10, INT: 10, VIT: 10, DEX: 10, LUK: 10 };

let state: HudState = {
  hp: 0,
  maxHp: 0,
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
    next.stats.LUK === state.stats.LUK
  ) {
    return;
  }
  state = next;
  for (const listener of listeners) listener();
}
