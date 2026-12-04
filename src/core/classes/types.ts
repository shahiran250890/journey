import type { RarityId } from '../loot/types.ts';
import type { StatId, Stats } from '../progression.ts';

export const CLASS_IDS = ['warrior', 'archer', 'mage'] as const;

export type ClassId = (typeof CLASS_IDS)[number];

/** A character's class and the rarity it was unlocked at. Null is classless. */
export interface CharacterClass {
  id: ClassId;
  rarity: RarityId;
}

interface SkillNumbers {
  baseDamage: number;
  stat: StatId;
  statScale: number;
  cooldownTicks: number;
  manaCost: number;
}

/** How a skill resolves. The numbers are proposed, in content/classes.json `tuning.skills`. */
export type SkillTuning =
  | (SkillNumbers & {
      /** A circle in front of the player (Cleave, Shield Bash). */
      kind: 'melee-area';
      reach: number;
      radius: number;
      stunTicks?: number;
    })
  | (SkillNumbers & {
      /** Delayed hits on an area: Whirlwind on the player, Arrow Rain and Meteor at the aim. */
      kind: 'pulses';
      radius: number;
      pulses: number;
      intervalTicks: number;
      delayTicks: number;
      range: number;
      followPlayer: boolean;
    })
  | (SkillNumbers & {
      /** Several arrows in a spread (Multi-Shot). */
      kind: 'fan';
      arrows: number;
      spreadDegrees: number;
      speedPerTick: number;
      radius: number;
      range: number;
      lifetimeTicks: number;
    })
  | (SkillNumbers & {
      /** A backwards dodge with i-frames, then one arrow forward (Roll Back). */
      kind: 'roll-shot';
      distance: number;
      iframeTicks: number;
      speedPerTick: number;
      radius: number;
      range: number;
      lifetimeTicks: number;
    })
  | (SkillNumbers & {
      /** One projectile that bursts on impact (Fireball). */
      kind: 'bolt';
      speedPerTick: number;
      radius: number;
      splashRadius: number;
      range: number;
      lifetimeTicks: number;
    })
  | (SkillNumbers & {
      /** A ring around the player that damages and slows (Frost Nova). */
      kind: 'nova';
      radius: number;
      slowTicks: number;
      slowFactor: number;
    });

export interface SkillDef {
  id: string;
  name: string;
  /** Base skills come with the class. The extra skill needs Legendary or above. */
  tier: 'base' | 'extra';
  /** Short effect tag from the signed-off design (AoE, stun, slow, ...). */
  effect: string | null;
  tuning: SkillTuning;
}

export interface ClassDef {
  id: ClassId;
  name: string;
  thresholds: Partial<Stats>;
  /** Base skill 1 (Q), base skill 2 (F), extra skill (R). */
  skills: readonly [SkillDef, SkillDef, SkillDef];
  /** Class base-stat bonus at Common. Higher rarities multiply it. */
  bonus: Partial<Stats>;
  color: string;
}

export interface ClassLook {
  tint: number;
  glow: number;
  aura: number;
}

export interface ClassRules {
  classes: readonly ClassDef[];
  /** Approved rarity weights (Path A, and the floor for everything else). */
  rarityWeights: readonly { id: RarityId; weight: number }[];
  /** Path B: the special class quest rolls only among these. */
  questRarities: readonly RarityId[];
  extraSkillMinRarity: RarityId;
  bonusMultipliers: Record<RarityId, number>;
  looks: Record<RarityId, ClassLook>;
  bossStatusMultiplier: number;
  hotkeys: readonly string[];
}

/** One skill slot as the HUD and the simulation see it. */
export interface SkillSlot {
  skill: SkillDef;
  slot: 0 | 1 | 2;
  unlocked: boolean;
}
