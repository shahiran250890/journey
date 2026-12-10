import type { SeededRng } from '../rng.ts';
import { resolveCircleMove } from '../world/collision.ts';
import type { Aabb, Shape, Vec } from '../world/types.ts';
import { steerTowards } from './steer.ts';
import type {
  BossAttackId,
  BossDef,
  BossState,
  MonsterActor,
  Telegraph,
  TelegraphKind,
} from './types.ts';

/**
 * The dungeon boss. It wakes when the player comes within aggro range, then
 * walks a fixed attack pattern per phase. Every attack is telegraphed: a
 * circle is marked on the ground when the windup starts and deals damage to
 * a player standing inside it when the windup ends. Dodging (i-frames) or
 * stepping out avoids it. Below `phaseTwo.atHpFraction` of its HP it roars
 * once and switches to the phase-two pattern: faster, shorter windups, and
 * spikes aimed at the player. In both phases a player who keeps their
 * distance draws the charge: a marked lane toward where they are heading, a
 * rush down it, and a shockwave where it stops, so circling at range is not
 * free. Only spike offsets use the RNG, so a fight is deterministic for a seed.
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
    chargeReadyAt: 0,
    chargeTo: null,
    lastPlayer: null,
    stunnedUntil: 0,
    volleyReadyAt: 0,
    volleyLeft: 0,
    volleyNextAt: 0,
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
  const velocity = state.lastPlayer
    ? { x: world.player.x - state.lastPlayer.x, y: world.player.y - state.lastPlayer.y }
    : { x: 0, y: 0 };
  state.lastPlayer = { x: world.player.x, y: world.player.y };
  if (state.casting === 'volley' && state.volleyLeft > 0 && tick >= state.volleyNextAt) {
    telegraphs = [...telegraphs, throwBoulder(boss, def, world, velocity)];
  }
  if (state.casting && tick >= boss.windupUntil) {
    const recover =
      state.casting === 'charge'
        ? def.charge.recoverTicks
        : state.casting === 'volley'
          ? def.volley.recoverTicks
          : def.attacks[state.casting].recoverTicks;
    if (state.casting === 'charge' && state.chargeTo) {
      boss.x = state.chargeTo.x;
      boss.y = state.chargeTo.y;
      state.chargeTo = null;
    }
    const cooldown = state.phase === 2 ? def.phaseTwo.cooldownMultiplier : 1;
    state.nextActionAt = tick + Math.round(recover * cooldown);
    state.casting = null;
    boss.windupUntil = 0;
  }
  // A stun stops movement and new attacks. A windup already marked still lands.
  if (state.casting || tick < state.roarUntil || tick < state.stunnedUntil) {
    boss.ai = 'attack';
    return telegraphs;
  }
  face(boss, world.player);
  const charge = def.charge;
  if (
    tick >= state.nextActionAt &&
    tick >= state.chargeReadyAt &&
    distance >= charge.minRange &&
    distance <= charge.maxRange
  ) {
    return [...telegraphs, ...castCharge(boss, def, world, velocity)];
  }
  const volley = def.volley;
  if (
    tick >= state.nextActionAt &&
    tick >= state.volleyReadyAt &&
    distance >= volley.minRange &&
    distance <= volley.maxRange
  ) {
    state.casting = 'volley';
    state.volleyLeft = volley.count;
    state.volleyNextAt = tick;
    state.volleyReadyAt = tick + volley.cooldownTicks;
    boss.ai = 'attack';
    return [...telegraphs, throwBoulder(boss, def, world, velocity)];
  }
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
  const slowed = tick < (boss.slowUntil ?? 0) ? (boss.slowFactor ?? 1) : 1;
  const speed =
    boss.moveSpeedPerTick * (state.phase === 2 ? def.phaseTwo.speedMultiplier : 1) * slowed;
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
  const landed = new Set<string>();
  for (const telegraph of telegraphs) {
    if (telegraph.sourceId !== boss.id || telegraph.landTick > world.tick) {
      kept.push(telegraph);
      continue;
    }
    const inside =
      Math.hypot(world.player.x - telegraph.x, world.player.y - telegraph.y) <= telegraph.radius;
    if (!inside || telegraph.zoneId !== world.zoneId || landed.has(telegraph.group)) continue;
    landed.add(telegraph.group);
    world.hurtPlayer(telegraph.damage);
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
  const make = (x: number, y: number): Telegraph =>
    markTelegraph(boss, world, id, x, y, attack.radius, landTick, attack.damage);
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
  const mark = make(boss.x + boss.facingX * attack.reach, boss.y + boss.facingY * attack.reach);
  const after = id === 'slam' ? def.attacks.slam.aftershock : undefined;
  if (!after) return [mark];
  return [
    mark,
    markTelegraph(
      boss,
      world,
      'shockwave',
      boss.x,
      boss.y,
      after.radius,
      landTick + after.delayTicks,
      after.damage,
    ),
  ];
}

function markTelegraph(
  boss: MonsterActor,
  world: BossWorld,
  attack: TelegraphKind,
  x: number,
  y: number,
  radius: number,
  landTick: number,
  damage: number,
  group?: string,
): Telegraph {
  const id = world.nextTelegraphId();
  return {
    id,
    zoneId: boss.zoneId,
    sourceId: boss.id,
    attack,
    group: group ?? id,
    x: Math.min(world.bounds.maxX, Math.max(world.bounds.minX, x)),
    y: Math.min(world.bounds.maxY, Math.max(world.bounds.minY, y)),
    radius,
    startTick: world.tick,
    landTick,
    damage,
  };
}

/**
 * One boulder of a volley, marked where the player will be when it lands if
 * they keep their current velocity. The volley's casting ends one interval
 * after the last throw.
 */
function throwBoulder(
  boss: MonsterActor,
  def: BossDef,
  world: BossWorld,
  velocity: Vec,
): Telegraph {
  const state = boss.boss;
  const volley = def.volley;
  const windupScale = state?.phase === 2 ? def.phaseTwo.windupMultiplier : 1;
  const windup = Math.max(1, Math.round(volley.windupTicks * windupScale));
  if (state) {
    state.volleyLeft -= 1;
    state.volleyNextAt = world.tick + volley.intervalTicks;
    boss.windupUntil =
      state.volleyLeft > 0 ? state.volleyNextAt + 1 : world.tick + volley.intervalTicks;
  }
  face(boss, world.player);
  return markTelegraph(
    boss,
    world,
    'boulder',
    world.player.x + velocity.x * windup * volley.lead,
    world.player.y + velocity.y * windup * volley.lead,
    volley.radius,
    world.tick + windup,
    volley.damage,
  );
}

const CHARGE_STEP = 0.2;

/**
 * Marks the charge lane and the shockwave. The lane aims where the player
 * will be at the end of the windup if they keep moving the same way (scaled
 * by `lead`), carries on `overshoot` past it, stops at walls, and never
 * leaves the leash. The rush hurts at most once; the shockwave lands
 * `delayTicks` after it, around the stop point.
 */
export function castCharge(
  boss: MonsterActor,
  def: BossDef,
  world: BossWorld,
  velocity: Vec,
): Telegraph[] {
  const state = boss.boss;
  if (!state) return [];
  const charge = def.charge;
  const windupScale = state.phase === 2 ? def.phaseTwo.windupMultiplier : 1;
  const windup = Math.max(1, Math.round(charge.windupTicks * windupScale));
  const landTick = world.tick + windup;
  const aim = {
    x: world.player.x + velocity.x * windup * charge.lead,
    y: world.player.y + velocity.y * windup * charge.lead,
  };
  let dx = aim.x - boss.x;
  let dy = aim.y - boss.y;
  let length = Math.hypot(dx, dy);
  if (length < 1e-6) {
    dx = boss.facingX;
    dy = boss.facingY;
    length = 1;
  }
  const ux = dx / length;
  const uy = dy / length;
  const travel = Math.min(length + charge.overshoot, charge.maxRange + charge.overshoot);
  // Walk the lane in small steps so walls stop it rather than being skipped.
  let end: Vec = { x: boss.x, y: boss.y };
  const steps = Math.ceil(travel / CHARGE_STEP);
  for (let index = 0; index < steps; index += 1) {
    const stride = Math.min(CHARGE_STEP, travel - index * CHARGE_STEP);
    const next = resolveCircleMove(
      end,
      { x: ux * stride, y: uy * stride },
      boss.bodyRadius,
      world.blockers,
      world.bounds,
    );
    if (Math.hypot(next.x - boss.homeX, next.y - boss.homeY) > def.leashRadius) break;
    if (Math.hypot(next.x - end.x, next.y - end.y) < stride * 0.5) {
      end = next;
      break;
    }
    end = next;
  }
  state.casting = 'charge';
  state.chargeTo = end;
  state.chargeReadyAt = world.tick + charge.cooldownTicks;
  boss.windupUntil = landTick;
  boss.ai = 'attack';
  face(boss, end);
  const laneLength = Math.hypot(end.x - boss.x, end.y - boss.y);
  const spacing = charge.laneRadius;
  const marks = Math.max(1, Math.ceil(laneLength / spacing));
  const group = `${boss.id}-charge-${world.tick}`;
  const lane: Telegraph[] = [];
  for (let index = 1; index <= marks; index += 1) {
    const t = index / marks;
    lane.push(
      markTelegraph(
        boss,
        world,
        'charge',
        boss.x + (end.x - boss.x) * t,
        boss.y + (end.y - boss.y) * t,
        charge.laneRadius,
        landTick,
        charge.damage,
        group,
      ),
    );
  }
  const wave = charge.shockwave;
  lane.push(
    markTelegraph(
      boss,
      world,
      'shockwave',
      end.x,
      end.y,
      wave.radius,
      landTick + wave.delayTicks,
      wave.damage,
    ),
  );
  return lane;
}

function face(boss: MonsterActor, target: Vec): void {
  const dx = target.x - boss.x;
  const dy = target.y - boss.y;
  const length = Math.hypot(dx, dy);
  if (length < 1e-6) return;
  boss.facingX = dx / length;
  boss.facingY = dy / length;
}
