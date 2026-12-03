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
}

const listeners = new Set<() => void>();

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
    next.dodgeReady === state.dodgeReady
  ) {
    return;
  }
  state = next;
  for (const listener of listeners) listener();
}
