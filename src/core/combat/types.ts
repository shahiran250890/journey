import type { ZoneMonsterScaling } from '../hiddenDungeon.ts';
import type { StatId } from '../progression.ts';
import type { Shape, Vec } from '../world/types.ts';

export type MonsterAi = 'idle' | 'chase' | 'attack' | 'return';

export interface Vitals {
  hp: number;
  maxHp: number;
  alive: boolean;
  godMode: boolean;
  /** Total XP earned. The simulation spends it against the XP curve. */
  xp: number;
  style: 'melee' | 'magic' | 'ranged';
  facingX: number;
  facingY: number;
  iframesUntil: number;
  hurtUntil: number;
  cooldownUntil: { melee: number; magic: number; ranged: number; dodge: number };
  /** Class skills: the tick each skill id may be used again. */
  skillReadyAt: Record<string, number>;
  /** Mana for class skills. Fractional while it regenerates. */
  mana: number;
  maxMana: number;
}

export interface MonsterActor {
  id: string;
  kind: string;
  name: string;
  zoneId: string;
  x: number;
  y: number;
  homeX: number;
  homeY: number;
  hp: number;
  maxHp: number;
  alive: boolean;
  ai: MonsterAi;
  facingX: number;
  facingY: number;
  attackReadyAt: number;
  respawnAt: number;
  hurtUntil: number;
  /** Tick when a committed swing lands. 0 means no swing is winding up. */
  windupUntil: number;
  attackWindupTicks: number;
  bodyRadius: number;
  aggroRadius: number;
  attackRange: number;
  leashRadius: number;
  moveSpeedPerTick: number;
  attackCooldownTicks: number;
  damage: number;
  defence: number;
  respawnTicks: number;
  xp: number;
  /** Present only on the dungeon boss. Ordinary monsters use the camp AI. */
  boss?: BossState;
  /** Shield Bash: no movement and no attack before this tick. */
  stunnedUntil?: number;
  /** Frost Nova: movement is multiplied by slowFactor before this tick. */
  slowUntil?: number;
  slowFactor?: number;
}

/** A delayed skill hit on an area (Whirlwind pulses, Arrow Rain, Meteor). */
export interface SkillEffect {
  id: string;
  skillId: string;
  zoneId: string;
  x: number;
  y: number;
  radius: number;
  /** Whirlwind: the area is centred on the player when it lands. */
  followPlayer: boolean;
  landTick: number;
  scaled: number;
  crit: boolean;
}

/** What the renderer draws for a skill: a burst or a marked area that is about to land. */
export interface SkillFx {
  id: string;
  skillId: string;
  zoneId: string;
  x: number;
  y: number;
  radius: number;
  startTick: number;
  untilTick: number;
}

export type BossAttackId = 'cleave' | 'slam' | 'spikes';

/** What a telegraph marks: a pattern attack, or one half of the charge. */
export type TelegraphKind = BossAttackId | 'charge' | 'shockwave' | 'boulder';

export interface BossState {
  phase: 1 | 2;
  engaged: boolean;
  /** Index into the current phase's attack pattern. */
  patternIndex: number;
  /** The attack winding up now, or null. */
  casting: BossAttackId | 'charge' | 'volley' | null;
  /** No new attack starts before this tick. */
  nextActionAt: number;
  /** The phase-two roar: the boss stands still until this tick. */
  roarUntil: number;
  /** Set by any damage: the boss engages on its next step wherever the player is. */
  provoked: boolean;
  /** No charge starts before this tick. */
  chargeReadyAt: number;
  /** Where a winding-up charge ends. The boss moves there when it lands. */
  chargeTo: Vec | null;
  /** The player's position on the previous boss step, for leading the charge. */
  lastPlayer: Vec | null;
  /** Shield Bash and similar: no movement and no new attack before this tick. */
  stunnedUntil: number;
  /** No boulder volley starts before this tick. */
  volleyReadyAt: number;
  /** Boulders still to throw in the current volley, and when the next one goes. */
  volleyLeft: number;
  volleyNextAt: number;
}

/** A marked area on the ground that deals damage when its windup ends. */
export interface Telegraph {
  id: string;
  zoneId: string;
  sourceId: string;
  attack: TelegraphKind;
  /** Telegraphs that share a group hurt the player at most once (a charge's path). */
  group: string;
  x: number;
  y: number;
  radius: number;
  startTick: number;
  landTick: number;
  damage: number;
}

export interface BossAttackDef {
  damage: number;
  windupTicks: number;
  recoverTicks: number;
  /** The boss starts this attack when the player is at most this far away. */
  triggerRange: number;
  /** How far in front of the boss the circle is centred. 0 is on the boss. */
  reach: number;
  radius: number;
}

export interface BossDef {
  id: string;
  name: string;
  zoneId: string;
  home: Vec;
  hp: number;
  defence: number;
  xp: number;
  bodyRadius: number;
  moveSpeedPerTick: number;
  aggroRadius: number;
  /** The fight resets when the player is farther than this from the boss's home. */
  leashRadius: number;
  respawnTicks: number;
  openingDelayTicks: number;
  /**
   * Scales the fight to the player's level (1 = no change): max HP is
   * `hp × (1 + hpPerLevel × (level − 1))` and every boss hit is multiplied by
   * `1 + damagePerLevel × (level − 1)`. Optional so older test fixtures still build.
   */
  levelScaling?: { hpPerLevel: number; damagePerLevel: number };
  phaseTwo: {
    atHpFraction: number;
    roarTicks: number;
    speedMultiplier: number;
    cooldownMultiplier: number;
    windupMultiplier: number;
  };
  patterns: { one: readonly BossAttackId[]; two: readonly BossAttackId[] };
  attacks: {
    cleave: BossAttackDef;
    /**
     * The aftershock, when set, is a second ring centred on the boss that
     * lands `delayTicks` after the slam: one dodge cannot cover both, so a
     * player hugging the boss has to walk out of it.
     */
    slam: BossAttackDef & { aftershock?: { damage: number; delayTicks: number; radius: number } };
    spikes: BossAttackDef & { count: number; spread: number };
  };
  /**
   * The gap-closer, in both phases. When the player stands between minRange
   * and maxRange, the boss marks a lane to where the player is heading and
   * rushes down it when the windup ends, then a shockwave lands around the
   * spot it stopped at. Its own cooldown; the attack pattern does not move.
   */
  charge: BossChargeDef;
  /**
   * The ranged attack, in both phases. Against a player between minRange and
   * maxRange the boss stands and throws `count` boulders, one every
   * `intervalTicks`, each marked where the player is heading and landing
   * `windupTicks` later. One dodge covers one boulder, not the volley.
   */
  volley: BossVolleyDef;
}

export interface BossVolleyDef {
  damage: number;
  windupTicks: number;
  intervalTicks: number;
  count: number;
  radius: number;
  lead: number;
  minRange: number;
  maxRange: number;
  cooldownTicks: number;
  recoverTicks: number;
}

export interface BossChargeDef {
  damage: number;
  windupTicks: number;
  recoverTicks: number;
  cooldownTicks: number;
  minRange: number;
  maxRange: number;
  /** Radius of each circle along the lane. */
  laneRadius: number;
  /** How far past the aimed point the rush carries on. */
  overshoot: number;
  /** Share of the player's current velocity, over the windup, added to the aim. */
  lead: number;
  shockwave: { damage: number; delayTicks: number; radius: number };
}

export interface ProjectileActor {
  id: string;
  zoneId: string;
  style: 'magic' | 'ranged';
  x: number;
  y: number;
  vx: number;
  vy: number;
  radius: number;
  scaled: number;
  crit: boolean;
  splashRadius: number;
  range: number;
  ttl: number;
  originX: number;
  originY: number;
  /** Set when a class skill fired it (Multi-Shot, Roll Back, Fireball). */
  skillId?: string;
}

export interface CombatFeedback {
  id: number;
  tick: number;
  zoneId: string;
  x: number;
  y: number;
  kind: 'damage' | 'heal' | 'level-up';
  amount: number;
  crit: boolean;
}

export interface SwingState {
  kind: 'melee' | 'magic' | 'ranged' | 'dodge';
  x: number;
  y: number;
  radius: number;
  untilTick: number;
}

export interface MeleeAttack {
  id: string;
  baseDamage: number;
  stat: StatId;
  statScale: number;
  cooldownTicks: number;
  reach: number;
  radius: number;
}

export interface BoltAttack {
  id: string;
  baseDamage: number;
  stat: StatId;
  statScale: number;
  cooldownTicks: number;
  speedPerTick: number;
  radius: number;
  splashRadius: number;
  range: number;
  lifetimeTicks: number;
}

export interface DodgeNumbers {
  id: string;
  cooldownTicks: number;
  distance: number;
  iframeTicks: number;
}

export interface CombatRules {
  minDamage: number;
  hurtFlashTicks: number;
  feedbackTicks: number;
  homeArrive: number;
  critChancePerLuk: number;
  critMultiplier: number;
  maxHpBase: number;
  maxHpPerVit: number;
  defencePerVit: number;
  healOnKill: number;
  /**
   * Gear healing (lifesteal plus artifact heal-on-kill) is capped to this share
   * of max HP per period. The base heal on kill is not part of the cap.
   * Missing means uncapped.
   */
  gearHealCap?: { periodTicks: number; maxHpFraction: number };
  attacks: {
    melee: MeleeAttack;
    magic: BoltAttack;
    ranged: BoltAttack;
    dodge: DodgeNumbers;
  };
}

export interface MonsterDef {
  id: string;
  name: string;
  hp: number;
  damage: number;
  defence: number;
  attackRange: number;
  attackCooldownTicks: number;
  aggroRadius: number;
  leashRadius: number;
  moveSpeedPerTick: number;
  bodyRadius: number;
  respawnTicks: number;
  count: number;
  xp: number;
  attackWindupTicks: number;
}

export interface CampSite {
  id: string;
  zoneId: string;
  monsterId: string;
  shape: Shape;
}

export interface CombatOptions {
  stats: Record<StatId, number>;
  rules: CombatRules;
  monsters: readonly MonsterDef[];
  camps: readonly CampSite[];
  spawnSalt: number;
  spawnGridStep: number;
  boss?: BossDef;
  zoneScaling?: Readonly<Record<string, ZoneMonsterScaling>>;
  /** Stun and slow on the boss last this share of their length. Default 1. */
  bossStatusMultiplier?: number;
  /** Mana from INT, per tick. Without it there is no mana and skills cost nothing. */
  mana?: ManaRules;
}

export interface ManaRules {
  base: number;
  perInt: number;
  regenPerTick: number;
  regenPerIntPerTick: number;
}

export function maxManaFor(rules: ManaRules, int: number): number {
  return Math.max(0, Math.round(rules.base + Math.max(0, int) * rules.perInt));
}

export function manaRegenPerTick(rules: ManaRules, int: number): number {
  return rules.regenPerTick + Math.max(0, int) * rules.regenPerIntPerTick;
}

export function dormantVitals(): Vitals {
  const diagonal = Math.SQRT1_2;
  return {
    hp: 1,
    maxHp: 1,
    alive: true,
    godMode: false,
    xp: 0,
    style: 'melee',
    facingX: diagonal,
    facingY: diagonal,
    iframesUntil: 0,
    hurtUntil: 0,
    cooldownUntil: { melee: 0, magic: 0, ranged: 0, dodge: 0 },
    skillReadyAt: {},
    mana: 0,
    maxMana: 0,
  };
}

export function actorFromDef(
  def: MonsterDef,
  id: string,
  zoneId: string,
  point: Vec,
): MonsterActor {
  return {
    id,
    kind: def.id,
    name: def.name,
    zoneId,
    x: point.x,
    y: point.y,
    homeX: point.x,
    homeY: point.y,
    hp: def.hp,
    maxHp: def.hp,
    alive: true,
    ai: 'idle',
    facingX: 1,
    facingY: 0,
    attackReadyAt: 0,
    respawnAt: 0,
    hurtUntil: 0,
    windupUntil: 0,
    attackWindupTicks: def.attackWindupTicks,
    bodyRadius: def.bodyRadius,
    aggroRadius: def.aggroRadius,
    attackRange: def.attackRange,
    leashRadius: def.leashRadius,
    moveSpeedPerTick: def.moveSpeedPerTick,
    attackCooldownTicks: def.attackCooldownTicks,
    damage: def.damage,
    defence: def.defence,
    respawnTicks: def.respawnTicks,
    xp: def.xp,
  };
}

/** The boss's max HP for a fight against a player of this level. */
export function bossHpForLevel(def: BossDef, level: number): number {
  const per = def.levelScaling?.hpPerLevel ?? 0;
  return Math.max(1, Math.round(def.hp * (1 + per * Math.max(0, level - 1))));
}

/** Multiplier on the boss's damage against a player of this level. */
export function bossDamageForLevel(def: BossDef, level: number): number {
  const per = def.levelScaling?.damagePerLevel ?? 0;
  return 1 + per * Math.max(0, level - 1);
}
