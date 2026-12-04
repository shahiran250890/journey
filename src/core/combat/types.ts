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
