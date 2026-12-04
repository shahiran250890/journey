import type { SeededRng } from '../rng.ts';
import type { Aabb, Shape, Vec } from '../world/types.ts';
import { steerTowards } from './steer.ts';
import type { BossAttackId, BossDef, BossState, MonsterActor, Telegraph } from './types.ts';

/**
 * The dungeon boss. It wakes when the player comes within aggro range, then
 * walks a fixed attack pattern per phase. Every attack is telegraphed: a
 * circle is marked on the ground when the windup starts and deals damage to
 * a player standing inside it when the windup ends. Dodging (i-frames) or
 * stepping out avoids it. Below `phaseTwo.atHpFraction` of its HP it roars
 * once and switches to the phase-two pattern: faster, shorter windups, and
 * spikes aimed at the player. Only spike offsets use the RNG, so a fight is
 * deterministic for a seed.
 */

export function freshBossState(): BossState {
  return {
    phase: 1,
    engaged: false,
    patternIndex: 0,
    casting: null,
    nextActionAt: 0,
    roarUntil: 0,
    provoked: false,
  };
}

export function createBossActor(def: BossDef): MonsterActor {
  const cleave = def.attacks.cleave;
  return {
    id: def.id,
    kind: def.id,
    name: def.name,
    zoneId: def.zoneId,
    x: def.home.x,
    y: def.home.y,
    homeX: def.home.x,
    homeY: def.home.y,
    hp: def.hp,
    maxHp: def.hp,
    alive: true,
    ai: 'idle',
    facingX: 0,
    facingY: 1,
    attackReadyAt: 0,
    respawnAt: 0,
    hurtUntil: 0,
    windupUntil: 0,
    attackWindupTicks: cleave.windupTicks,
    bodyRadius: def.bodyRadius,
    aggroRadius: def.aggroRadius,
    attackRange: cleave.triggerRange,
    leashRadius: def.leashRadius,
    moveSpeedPerTick: def.moveSpeedPerTick,
    attackCooldownTicks: cleave.windupTicks + cleave.recoverTicks,
    damage: cleave.damage,
    defence: def.defence,
    respawnTicks: def.respawnTicks,
    xp: def.xp,
    boss: freshBossState(),
  };
}

export interface BossWorld {
  tick: number;
  zoneId: string;
  player: Vec;
  playerAlive: boolean;
  telegraphs: Telegraph[];
  blockers: readonly Shape[];
  bounds: Aabb;
  rng: SeededRng;
  /** Applies a landed hit: defence, i-frames, and god mode are the caller's job. */
  hurtPlayer: (damage: number) => void;
  /** Called once when the boss enters phase two. */
  onPhaseTwo?: () => void;
  nextTelegraphId: () => string;
}

/** Back to full HP at home, phase one, idle. Its unlanded telegraphs vanish. */
export function resetBoss(boss: MonsterActor, telegraphs: Telegraph[]): Telegraph[] {
  boss.hp = boss.maxHp;
  boss.x = boss.homeX;
  boss.y = boss.homeY;
  boss.ai = 'idle';
  boss.windupUntil = 0;
  boss.boss = freshBossState();
  return telegraphs.filter((telegraph) => telegraph.sourceId !== boss.id);
}

/** Debug: force a phase. Phase two drops HP to the threshold if it is above it. */
export function setBossPhase(boss: MonsterActor, def: BossDef, phase: 1 | 2, tick: number): void {
  const state = boss.boss;
  if (!state || !boss.alive) return;
  if (phase === 1) {
    boss.hp = boss.maxHp;
    state.phase = 1;
    state.patternIndex = 0;
    return;
  }
  const threshold = Math.floor(boss.maxHp * def.phaseTwo.atHpFraction);
  boss.hp = Math.min(boss.hp, threshold);
  enterPhaseTwo(boss, def, tick);
}

function enterPhaseTwo(boss: MonsterActor, def: BossDef, tick: number): void {
  const state = boss.boss;
  if (!state || state.phase === 2) return;
  state.phase = 2;
  state.patternIndex = 0;
  state.roarUntil = tick + def.phaseTwo.roarTicks;
  state.nextActionAt = Math.max(state.nextActionAt, state.roarUntil);
}

export function bossPattern(def: BossDef, phase: 1 | 2): readonly BossAttackId[] {
  return phase === 1 ? def.patterns.one : def.patterns.two;
}

/** Next attack in the current phase's pattern. */
export function nextBossAttack(def: BossDef, state: BossState): BossAttackId {
  const pattern = bossPattern(def, state.phase);
  const attack = pattern[state.patternIndex % pattern.length];
  if (!attack) throw new Error('boss pattern is empty');
  return attack;
}

/** One tick of boss behaviour. Returns the telegraph list to keep. */
export function stepBoss(boss: MonsterActor, def: BossDef, world: BossWorld): Telegraph[] {
  const state = boss.boss;
  if (!state || !boss.alive) return world.telegraphs;
  let telegraphs = world.telegraphs;
  const inZone = world.zoneId === boss.zoneId;
  const playerFromHome = Math.hypot(world.player.x - boss.homeX, world.player.y - boss.homeY);
  // The fight resets when the player leaves, dies, or is past the leash. A
  // boss hit from beyond the leash resets too, so damage dealt from out
  // there never sticks: it heals to full on the same tick.
  const pastLeash = playerFromHome > def.leashRadius;
  if (!inZone || !world.playerAlive || ((state.engaged || state.provoked) && pastLeash)) {
    if (state.engaged || state.provoked || boss.hp < boss.maxHp) {
      return resetBoss(boss, telegraphs);
    }
    return telegraphs;
  }
  const tick = world.tick;
  const distance = Math.hypot(world.player.x - boss.x, world.player.y - boss.y);
  if (!state.engaged) {
    // Any damage wakes it, whatever the distance.
    const noticed = state.provoked || distance <= def.aggroRadius;
    if (!noticed || pastLeash) return telegraphs;
    state.engaged = true;
    state.nextActionAt = tick + def.openingDelayTicks;
  }
  if (state.phase === 1 && boss.hp <= boss.maxHp * def.phaseTwo.atHpFraction) {
    enterPhaseTwo(boss, def, tick);
    world.onPhaseTwo?.();
  }
  telegraphs = landTelegraphs(boss, world, telegraphs);
  if (state.casting && tick >= boss.windupUntil) {
    const attack = def.attacks[state.casting];
    const cooldown = state.phase === 2 ? def.phaseTwo.cooldownMultiplier : 1;
    state.nextActionAt = tick + Math.round(attack.recoverTicks * cooldown);
    state.casting = null;
    boss.windupUntil = 0;
  }
  if (state.casting || tick < state.roarUntil) {
    boss.ai = 'attack';
    return telegraphs;
  }
  face(boss, world.player);
  const next = nextBossAttack(def, state);
  const attack = def.attacks[next];
  if (tick >= state.nextActionAt && distance <= attack.triggerRange) {
    return [...telegraphs, ...castAttack(boss, def, next, world)];
  }
  const closeEnough = distance <= def.attacks.cleave.triggerRange * 0.8;
  if (closeEnough) {
    boss.ai = 'attack';
    return telegraphs;
  }
  boss.ai = 'chase';
  const speed = boss.moveSpeedPerTick * (state.phase === 2 ? def.phaseTwo.speedMultiplier : 1);
  const step = steerTowards(
    boss,
    world.player,
    speed,
    boss.bodyRadius,
    world.blockers,
    world.bounds,
  );
  // The boss never leaves its hall: a step past the leash is refused.
  if (Math.hypot(step.x - boss.homeX, step.y - boss.homeY) <= def.leashRadius) {
    boss.x = step.x;
    boss.y = step.y;
  }
  return telegraphs;
}

function landTelegraphs(
  boss: MonsterActor,
  world: BossWorld,
  telegraphs: Telegraph[],
): Telegraph[] {
  const kept: Telegraph[] = [];
  for (const telegraph of telegraphs) {
    if (telegraph.sourceId !== boss.id || telegraph.landTick > world.tick) {
      kept.push(telegraph);
      continue;
    }
    const inside =
      Math.hypot(world.player.x - telegraph.x, world.player.y - telegraph.y) <= telegraph.radius;
    if (inside && telegraph.zoneId === world.zoneId) world.hurtPlayer(telegraph.damage);
  }
  return kept;
}

function castAttack(
  boss: MonsterActor,
  def: BossDef,
  id: BossAttackId,
  world: BossWorld,
): Telegraph[] {
  const state = boss.boss;
  if (!state) return [];
  const attack = def.attacks[id];
  const windupScale = state.phase === 2 ? def.phaseTwo.windupMultiplier : 1;
  const windup = Math.max(1, Math.round(attack.windupTicks * windupScale));
  const landTick = world.tick + windup;
  state.casting = id;
  state.patternIndex += 1;
  boss.windupUntil = landTick;
  boss.ai = 'attack';
  const make = (x: number, y: number): Telegraph => {
    const clamped = {
      x: Math.min(world.bounds.maxX, Math.max(world.bounds.minX, x)),
      y: Math.min(world.bounds.maxY, Math.max(world.bounds.minY, y)),
    };
    return {
      id: world.nextTelegraphId(),
      zoneId: boss.zoneId,
      sourceId: boss.id,
      attack: id,
      x: clamped.x,
      y: clamped.y,
      radius: attack.radius,
      startTick: world.tick,
      landTick,
      damage: attack.damage,
    };
  };
  if (id === 'spikes') {
    const spikes = def.attacks.spikes;
    const marks = [make(world.player.x, world.player.y)];
    for (let index = 1; index < spikes.count; index += 1) {
      const angle = world.rng.next() * Math.PI * 2;
      const distance = spikes.spread * (0.5 + world.rng.next() * 0.5);
      marks.push(
        make(
          world.player.x + Math.cos(angle) * distance,
          world.player.y + Math.sin(angle) * distance,
        ),
      );
    }
    return marks;
  }
  return [make(boss.x + boss.facingX * attack.reach, boss.y + boss.facingY * attack.reach)];
}

function face(boss: MonsterActor, target: Vec): void {
  const dx = target.x - boss.x;
  const dy = target.y - boss.y;
  const length = Math.hypot(dx, dy);
  if (length < 1e-6) return;
  boss.facingX = dx / length;
  boss.facingY = dy / length;
}
