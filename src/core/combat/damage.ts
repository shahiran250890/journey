export interface StrikeInput {
  baseDamage: number;
  statValue: number;
  statScale: number;
  critChance: number;
  critMultiplier: number;
  /** Uniform roll in [0, 1). A roll below critChance is a critical hit. */
  roll: number;
}

export interface StrikeRoll {
  scaled: number;
  crit: boolean;
}

/** Raw hit before defence. Critical hits multiply the scaled stat total. */
export function rollStrike(input: StrikeInput): StrikeRoll {
  if (!Number.isFinite(input.roll) || input.roll < 0 || input.roll >= 1) {
    throw new Error('roll must be in [0, 1)');
  }
  const raw = input.baseDamage + input.statValue * input.statScale;
  const crit = input.roll < input.critChance;
  return { scaled: raw * (crit ? input.critMultiplier : 1), crit };
}

/** Damage after defence. A real hit is at least minDamage. A zero swing deals 0. */
export function mitigate(scaled: number, defence: number, minDamage: number): number {
  if (scaled <= 0) return 0;
  return Math.max(minDamage, Math.round(scaled - defence));
}

export function maxHpFor(base: number, perVit: number, vit: number): number {
  return Math.max(1, Math.round(base + vit * perVit));
}

export function defenceFor(perVit: number, vit: number): number {
  return vit * perVit;
}

export function critChanceFor(perLuk: number, luk: number): number {
  return perLuk * luk;
}

/** Heal that cannot rise above max HP. */
export function healOnKill(hp: number, maxHp: number, amount: number): number {
  if (amount < 0) throw new Error('heal must not be negative');
  return Math.min(maxHp, hp + amount);
}
