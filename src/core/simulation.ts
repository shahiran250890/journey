import { CombatSession, type CombatSlice } from './combat/session.ts';
import { spawnCampMonsters } from './combat/spawn.ts';
import { dormantVitals, type CombatOptions } from './combat/types.ts';
import type {
  CombatFeedback,
  MonsterActor,
  ProjectileActor,
  SwingState,
  Vitals,
} from './combat/types.ts';
import { circleHitsShape, resolveCircleMove } from './world/collision.ts';
import type { Aabb, SpawnPoint, Vec, ZoneMap } from './world/types.ts';
import { SeededRng } from './rng.ts';

const ATTACK_STYLES = ['melee', 'magic', 'ranged'] as const;

export type AttackStyle = (typeof ATTACK_STYLES)[number];

export type Command =
  | { type: 'move'; x: number; y: number }
  | { type: 'aim'; x: number; y: number }
  | { type: 'attack'; style: AttackStyle }
  | { type: 'set-style'; style: AttackStyle }
  | { type: 'dodge' }
  | { type: 'use-item'; itemId: string }
  | { type: 'teleport'; zoneId: string; spawnId: string }
  | { type: 'teleport'; zoneId: string; x: number; y: number }
  | { type: 'respawn' }
  | { type: 'set-god-mode'; enabled: boolean }
  | { type: 'kill-all' }
  | { type: 'spawn-monster'; monsterId: string }
  | { type: 'set-hp'; hp: number };

export interface ZoneTransition {
  fromZone: string;
  toZone: string;
  spawnId: string;
  tick: number;
}

export interface WorldState {
  tick: number;
  zoneId: string;
  player: { x: number; y: number };
  lastAttack: { style: AttackStyle; tick: number } | null;
  lastItemUse: { itemId: string; tick: number } | null;
  lastTransition: ZoneTransition | null;
  vitals: Vitals;
  monsters: MonsterActor[];
  projectiles: ProjectileActor[];
  feedback: CombatFeedback[];
  swing: SwingState | null;
}

export interface SimulationOptions {
  seed: number;
  moveSpeedPerTick: number;
  spawn: { x: number; y: number };
  bounds?: { minX: number; minY: number; maxX: number; maxY: number };
  zones?: readonly ZoneMap[];
  startingZone?: string;
  startingSpawn?: string;
  bodyRadius?: number;
  transitionLockTicks?: number;
  combat?: CombatOptions;
}

type Queued = Exclude<Command, { type: 'move' } | { type: 'aim' }>;

/**
 * Authoritative world for one client. Callers enqueue commands; only tick()
 * changes state. Phaser reads snapshots and interpolates between them.
 * Movement is normalized, then resolved against the current zone's blockers.
 * Combat, when configured, resolves on the same tick from content numbers.
 */
export class Simulation {
  private readonly rng: SeededRng;
  private readonly moveSpeedPerTick: number;
  private readonly bounds: SimulationOptions['bounds'];
  private readonly bodyRadius: number;
  private readonly transitionLockTicks: number;
  private readonly zoneMaps = new Map<string, ZoneMap>();
  private readonly homeZone: string;
  private readonly homeSpawn: string;
  private readonly origin: Vec;
  private readonly session: CombatSession | null;
  private state: WorldState;
  private previous: WorldState;
  private pendingMove: { x: number; y: number } | null = null;
  private pendingAim: { x: number; y: number } | null = null;
  private queue: Queued[] = [];
  private transitionLock = 0;
  private snapInterpolation = false;
  private previousActors = new Map<string, Vec>();

  constructor(options: SimulationOptions) {
    this.rng = new SeededRng(options.seed);
    this.moveSpeedPerTick = options.moveSpeedPerTick;
    this.bounds = options.bounds;
    this.bodyRadius = options.bodyRadius ?? 0;
    this.transitionLockTicks = options.transitionLockTicks ?? 15;
    this.origin = { x: options.spawn.x, y: options.spawn.y };
    let zoneId = 'default';
    let player = { x: options.spawn.x, y: options.spawn.y };
    if (options.zones) {
      for (const zone of options.zones) {
        if (this.zoneMaps.has(zone.id)) throw new Error(`duplicate zone ${zone.id}`);
        this.zoneMaps.set(zone.id, zone);
      }
      zoneId = options.startingZone ?? options.zones[0]?.id ?? zoneId;
      if (!this.zoneMaps.has(zoneId)) throw new Error(`unknown zone ${zoneId}`);
    }
    this.homeZone = zoneId;
    this.homeSpawn = options.startingSpawn ?? '';
    if (options.startingSpawn) {
      const point = this.spawnPoint(zoneId, options.startingSpawn);
      player = { x: point.x, y: point.y };
    }
    this.session = options.combat ? new CombatSession(options.combat, this.rng) : null;
    this.state = {
      tick: 0,
      zoneId,
      player,
      lastAttack: null,
      lastItemUse: null,
      lastTransition: null,
      vitals: this.session ? this.session.initialVitals() : dormantVitals(),
      monsters: options.combat
        ? spawnCampMonsters(
            options.combat.monsters,
            options.combat.camps,
            this.zoneMaps,
            options.seed,
            options.combat.spawnSalt,
            options.combat.spawnGridStep,
          )
        : [],
      projectiles: [],
      feedback: [],
      swing: null,
    };
    this.previous = structuredClone(this.state);
  }

  enqueue(command: Command): void {
    if (command.type === 'move' || command.type === 'aim') {
      if (!Number.isFinite(command.x) || !Number.isFinite(command.y)) {
        throw new Error(`${command.type} must be finite`);
      }
      if (command.type === 'move') this.pendingMove = { x: command.x, y: command.y };
      else this.pendingAim = { x: command.x, y: command.y };
      return;
    }
    if (command.type === 'attack' || command.type === 'set-style') {
      if (!isAttackStyle(command.style)) throw new Error('unknown attack style');
      this.queue.push(
        command.type === 'attack'
          ? { type: 'attack', style: command.style }
          : { type: 'set-style', style: command.style },
      );
      return;
    }
    if (command.type === 'teleport') {
      this.queue.push(this.validTeleport(command));
      return;
    }
    if (command.type === 'use-item') {
      if (command.itemId.trim() === '') throw new Error('item id is required');
      this.queue.push({ type: 'use-item', itemId: command.itemId.trim() });
      return;
    }
    if (command.type === 'spawn-monster') {
      if (!this.session) throw new Error('combat is not configured');
      this.session.knownMonster(command.monsterId);
      this.queue.push({ type: 'spawn-monster', monsterId: command.monsterId });
      return;
    }
    if (command.type === 'set-hp') {
      if (!Number.isFinite(command.hp)) throw new Error('hp must be finite');
      this.queue.push({ type: 'set-hp', hp: command.hp });
      return;
    }
    if (command.type === 'set-god-mode') {
      this.queue.push({ type: 'set-god-mode', enabled: command.enabled });
      return;
    }
    this.queue.push(command.type === 'dodge' ? { type: 'dodge' } : command);
  }

  tick(): void {
    this.previous = structuredClone(this.state);
    this.snapshotActors();
    if (this.transitionLock > 0) this.transitionLock -= 1;
    const move = this.pendingMove;
    const aim = this.pendingAim;
    this.pendingMove = null;
    this.pendingAim = null;
    if (move && this.state.vitals.alive) this.applyMove(move);
    if (aim) this.session?.faceToward(this.slice(), aim.x, aim.y);
    const resolvedTick = this.state.tick + 1;
    for (const command of this.queue) this.applyCommand(command, resolvedTick);
    this.queue = [];
    this.session?.step(this.slice(), resolvedTick, this.zoneMaps);
    this.state.tick = resolvedTick;
    if (this.zoneMaps.size > 0 && this.state.vitals.alive) this.refreshZone(resolvedTick);
    if (this.snapInterpolation) {
      this.previous = structuredClone(this.state);
      this.snapInterpolation = false;
    }
  }

  getState(): WorldState {
    return structuredClone(this.state);
  }

  getMap(zoneId: string): ZoneMap {
    const zone = this.zoneMaps.get(zoneId);
    if (!zone) throw new Error(`unknown zone ${zoneId}`);
    return zone;
  }

  getRngState(): number {
    return this.rng.getState();
  }

  /** alpha 0 is the previous tick; alpha 1 is the current tick. */
  interpolatePlayer(alpha: number): { x: number; y: number } {
    const t = Math.min(1, Math.max(0, alpha));
    return {
      x: this.previous.player.x + (this.state.player.x - this.previous.player.x) * t,
      y: this.previous.player.y + (this.state.player.y - this.previous.player.y) * t,
    };
  }

  /** Snaps when an actor jumped (respawn) so it does not slide across the map. */
  interpolateActor(id: string, alpha: number): Vec | null {
    const current = this.actorPosition(id);
    if (!current) return null;
    const previous = this.previousActors.get(id);
    if (!previous) return current;
    if (Math.hypot(current.x - previous.x, current.y - previous.y) > 1.5) return current;
    const t = Math.min(1, Math.max(0, alpha));
    return {
      x: previous.x + (current.x - previous.x) * t,
      y: previous.y + (current.y - previous.y) * t,
    };
  }

  private applyCommand(command: Queued, tick: number): void {
    const session = this.session;
    if (command.type === 'attack') {
      this.state.lastAttack = { style: command.style, tick };
      session?.playerAttack(
        this.slice(),
        command.style,
        tick,
        this.bodyRadius,
        this.currentBlockers(),
      );
      return;
    }
    if (command.type === 'set-style') {
      this.state.vitals.style = command.style;
      return;
    }
    if (command.type === 'use-item') {
      this.state.lastItemUse = { itemId: command.itemId, tick };
      return;
    }
    if (command.type === 'teleport') {
      if (!this.state.vitals.alive) return;
      this.applyTeleport(command);
      return;
    }
    if (command.type === 'dodge') {
      const next = session?.playerDodge(
        this.slice(),
        tick,
        this.bodyRadius,
        this.currentBlockers(),
        this.currentBounds(),
      );
      if (next) this.state.player = next;
      return;
    }
    if (command.type === 'respawn') {
      if (!session || this.state.vitals.alive) return;
      session.revivePlayer(this.slice());
      if (this.zoneMaps.size === 0) {
        this.state.player = { x: this.origin.x, y: this.origin.y };
        this.snapInterpolation = true;
        return;
      }
      this.enterZone(this.homeZone, this.homeSpawn, tick);
      return;
    }
    if (!session) return;
    if (command.type === 'set-god-mode') session.setGodMode(this.slice(), command.enabled);
    else if (command.type === 'kill-all') session.killAll(this.slice(), tick);
    else if (command.type === 'spawn-monster') session.spawnDebug(this.slice(), command.monsterId);
    else session.setHp(this.slice(), command.hp);
  }

  private applyMove(move: { x: number; y: number }): void {
    const length = Math.hypot(move.x, move.y);
    if (length === 0) return;
    const scale = this.moveSpeedPerTick / length;
    const delta = { x: move.x * scale, y: move.y * scale };
    const zone = this.zoneMaps.get(this.state.zoneId);
    if (!zone) {
      let x = this.state.player.x + delta.x;
      let y = this.state.player.y + delta.y;
      const bounds = this.bounds;
      if (bounds) {
        x = Math.min(bounds.maxX, Math.max(bounds.minX, x));
        y = Math.min(bounds.maxY, Math.max(bounds.minY, y));
      }
      this.state.player = { x, y };
      return;
    }
    this.state.player = resolveCircleMove(
      this.state.player,
      delta,
      this.bodyRadius,
      zone.blockers,
      { minX: 0, minY: 0, maxX: zone.width, maxY: zone.height },
    );
  }

  private refreshZone(tick: number): void {
    if (this.transitionLock > 0) return;
    const zone = this.zoneMaps.get(this.state.zoneId);
    if (!zone) return;
    for (const trigger of zone.triggers) {
      if (circleHitsShape(this.state.player, this.bodyRadius, trigger.shape)) {
        this.enterZone(trigger.targetZone, trigger.targetSpawn, tick);
        return;
      }
    }
  }

  private applyTeleport(command: Extract<Command, { type: 'teleport' }>): void {
    if ('spawnId' in command) {
      this.enterZone(command.zoneId, command.spawnId, this.state.tick + 1);
      return;
    }
    const zone = this.zoneMaps.get(command.zoneId);
    if (!zone) throw new Error(`unknown zone ${command.zoneId}`);
    const fromZone = this.state.zoneId;
    this.state.zoneId = command.zoneId;
    this.state.player = clampToMap({ x: command.x, y: command.y }, zone, this.bodyRadius);
    this.transitionLock = this.transitionLockTicks;
    this.snapInterpolation = true;
    this.session?.clearTransient(this.slice());
    if (fromZone !== command.zoneId) {
      this.state.lastTransition = {
        fromZone,
        toZone: command.zoneId,
        spawnId: '',
        tick: this.state.tick + 1,
      };
    }
  }

  private enterZone(zoneId: string, spawnId: string, tick: number): void {
    const fromZone = this.state.zoneId;
    const point = this.spawnPoint(zoneId, spawnId);
    this.state.zoneId = zoneId;
    this.state.player = { x: point.x, y: point.y };
    this.transitionLock = this.transitionLockTicks;
    this.snapInterpolation = true;
    this.session?.clearTransient(this.slice());
    this.state.lastTransition = { fromZone, toZone: zoneId, spawnId, tick };
  }

  private spawnPoint(zoneId: string, spawnId: string): SpawnPoint {
    const zone = this.zoneMaps.get(zoneId);
    if (!zone) throw new Error(`unknown zone ${zoneId}`);
    const spawn = zone.spawns.find((candidate) => candidate.id === spawnId);
    if (!spawn) throw new Error(`unknown spawn ${spawnId} in ${zoneId}`);
    return spawn;
  }

  private validTeleport(command: Extract<Command, { type: 'teleport' }>): Queued {
    if (!this.zoneMaps.has(command.zoneId)) throw new Error(`unknown zone ${command.zoneId}`);
    if ('spawnId' in command) {
      this.spawnPoint(command.zoneId, command.spawnId);
      return { type: 'teleport', zoneId: command.zoneId, spawnId: command.spawnId };
    }
    if (!Number.isFinite(command.x) || !Number.isFinite(command.y)) {
      throw new Error('teleport must be finite');
    }
    return { type: 'teleport', zoneId: command.zoneId, x: command.x, y: command.y };
  }

  private currentBlockers(): readonly ZoneMap['blockers'][number][] {
    return this.zoneMaps.get(this.state.zoneId)?.blockers ?? [];
  }

  private currentBounds(): Aabb | undefined {
    const zone = this.zoneMaps.get(this.state.zoneId);
    if (zone) return { minX: 0, minY: 0, maxX: zone.width, maxY: zone.height };
    return this.bounds;
  }

  private slice(): CombatSlice {
    return this.state;
  }

  private snapshotActors(): void {
    this.previousActors.clear();
    for (const monster of this.state.monsters) {
      this.previousActors.set(monster.id, { x: monster.x, y: monster.y });
    }
    for (const shot of this.state.projectiles) {
      this.previousActors.set(shot.id, { x: shot.x, y: shot.y });
    }
  }

  private actorPosition(id: string): Vec | null {
    const monster = this.state.monsters.find((candidate) => candidate.id === id);
    if (monster) return { x: monster.x, y: monster.y };
    const shot = this.state.projectiles.find((candidate) => candidate.id === id);
    if (shot) return { x: shot.x, y: shot.y };
    return null;
  }
}

function clampToMap(point: Vec, zone: ZoneMap, radius: number): Vec {
  const minX = radius;
  const minY = radius;
  const maxX = Math.max(radius, zone.width - radius);
  const maxY = Math.max(radius, zone.height - radius);
  return {
    x: Math.min(maxX, Math.max(minX, point.x)),
    y: Math.min(maxY, Math.max(minY, point.y)),
  };
}

function isAttackStyle(style: string): style is AttackStyle {
  return (ATTACK_STYLES as readonly string[]).includes(style);
}
