/** Combat numbers the character sheet shows on top of the stat-derived ones. */
export interface SheetExtras {
  /** 0 to 1, capped at 100%. */
  critChance: number;
  /** Crit damage multiplier, for example 1.75 for x1.75. */
  critDamage: number;
  /** Share of damage dealt that heals, 0 to 1. */
  lifesteal: number;
  /** Extra HP healed per kill from the artifact. */
  healOnKillBonus: number;
  /** Move speed multiplier, 1 is normal. */
  moveSpeed: number;
}

export function sheetExtras(input: {
  baseCritChance: number;
  critChanceBonus: number;
  critMultiplier: number;
  critMultiplierBonus: number;
  lifesteal: number;
  healOnKillBonus: number;
  moveSpeedMultiplier: number;
}): SheetExtras {
  return {
    critChance: Math.max(0, Math.min(1, input.baseCritChance + input.critChanceBonus)),
    critDamage: input.critMultiplier + input.critMultiplierBonus,
    lifesteal: input.lifesteal,
    healOnKillBonus: input.healOnKillBonus,
    moveSpeed: input.moveSpeedMultiplier,
  };
}

export function percent(value: number): string {
  const rounded = Math.round(value * 1000) / 10;
  return `${Number.isInteger(rounded) ? String(rounded) : rounded.toFixed(1)}%`;
}

/** "+12%" for 1.12, "-5%" for 0.95, "normal" for 1. */
export function speedLabel(multiplier: number): string {
  const change = Math.round((multiplier - 1) * 1000) / 10;
  if (change === 0) return 'normal';
  const text = Number.isInteger(change) ? String(change) : change.toFixed(1);
  return `${change > 0 ? '+' : ''}${text}%`;
}

/** "x1.75" for 1.75. */
export function multiplierLabel(value: number): string {
  return `x${Math.round(value * 100) / 100}`;
}
