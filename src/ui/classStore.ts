import type { Stats } from '../core/progression.ts';

export interface SkillView {
  id: string;
  name: string;
  /** The key label shown on the bar: Q, F, or R. */
  key: string;
  effect: string | null;
  tier: 'base' | 'extra';
  unlocked: boolean;
  cooldownLeft: number;
  cooldownTicks: number;
  /** Mana the skill costs, and whether the bar holds that much now. */
  manaCost: number;
  affordable: boolean;
  /** Just refused for lack of mana: the slot flashes. */
  refused: boolean;
}

export interface ClassOption {
  id: string;
  name: string;
  /** "STR 60 · VIT 40" */
  requirement: string;
  skills: string[];
}

export interface ClassState {
  classId: string | null;
  className: string | null;
  rarity: string | null;
  rarityColor: string | null;
  classColor: string | null;
  /** Class base-stat bonus, already multiplied by rarity. */
  bonus: Stats;
  skills: SkillView[];
  /** Path A: classes the character's stats unlock now. */
  offer: string[];
  /** Path B: the special class quest was turned in; pick a class. */
  pending: boolean;
  options: ClassOption[];
  extraUnlocked: boolean;
}

const listeners = new Set<() => void>();

let state: ClassState = {
  classId: null,
  className: null,
  rarity: null,
  rarityColor: null,
  classColor: null,
  bonus: { STR: 0, AGI: 0, INT: 0, VIT: 0, DEX: 0, LUK: 0 },
  skills: [],
  offer: [],
  pending: false,
  options: [],
  extraUnlocked: false,
};
let signature = '';

export function getClassState(): ClassState {
  return state;
}

export function subscribeClass(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** Replaces the class view and notifies only when something visible changed. */
export function setClassState(next: ClassState): void {
  const nextSignature = JSON.stringify(next);
  if (nextSignature === signature) return;
  signature = nextSignature;
  state = next;
  for (const listener of listeners) listener();
}

export function titleCase(value: string): string {
  return value.charAt(0).toUpperCase() + value.slice(1);
}

/** "Legendary Warrior", or "Classless". */
export function classLabel(view: Pick<ClassState, 'className' | 'rarity'>): string {
  if (!view.className || !view.rarity) return 'Classless';
  return `${titleCase(view.rarity)} ${view.className}`;
}
