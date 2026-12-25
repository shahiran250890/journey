import { describe, expect, it } from 'vitest';
import type { Stats } from '../progression.ts';
import { Simulation } from '../simulation.ts';
import type { Shape, ZoneMap } from '../world/types.ts';
import { loadShippedContent } from '../content/shipped.ts';
import { combatOptionsFromContent } from './setup.ts';
import type { CombatOptions, CombatRules, MonsterDef } from './types.ts';
import { parseTiledMap } from '../world/tiled.ts';
import { readFileSync } from 'node:fs';
import { circleHitsAny } from '../world/collision.ts';

const stats: Stats = { STR: 10, AGI: 10, INT: 10, VIT: 10, DEX: 10, LUK: 10 };

function rules(patch: Partial<CombatRules> = {}): CombatRules {
  return {
    minDamage: 1,
    hurtFlashTicks: 2,
    feedbackTicks: 8,
    homeArrive: 0.4,
    critChancePerLuk: 0,
    critMultiplier: 1.5,
    maxHpBase: 20,
    maxHpPerVit: 0,
    defencePerVit: 0,
    healOnKill: 14,
    attacks: {
      melee: {
        id: 'basic-melee-attack',
        baseDamage: 10,
        stat: 'STR',
        statScale: 0,
        cooldownTicks: 3,
        reach: 0.6,
        radius: 0.8,
      },
      magic: {
        id: 'basic-magic-attack',
        baseDamage: 8,
        stat: 'INT',
        statScale: 0,
        cooldownTicks: 3,
        speedPerTick: 2,
        radius: 0.3,
        splashRadius: 0.8,
        range: 8,
        lifetimeTicks: 6,
      },
      ranged: {
        id: 'basic-ranged-attack',
        baseDamage: 4,
        stat: 'AGI',
        statScale: 0,
        cooldownTicks: 3,
        speedPerTick: 2,
        radius: 0.25,
        splashRadius: 0,
        range: 8,
        lifetimeTicks: 6,
      },
      dodge: { id: 'dodge', cooldownTicks: 5, distance: 1.5, iframeTicks: 3 },
    },
    ...patch,
  };
}

function monster(patch: Partial<MonsterDef> = {}): MonsterDef {
  return {
    id: 'wolf',
    name: 'Wolf',
    hp: 30,
    damage: 10,
    defence: 0,
    attackRange: 1.2,
    attackCooldownTicks: 2,
    aggroRadius: 6,
    leashRadius: 10,
    moveSpeedPerTick: 0,
    bodyRadius: 0.3,
    respawnTicks: 5,
    count: 1,
    xp: 8,
    attackWindupTicks: 0,
    ...patch,
  };
}

function openZone(id: string, width = 20, height = 20): ZoneMap {
  return {
    id,
    width,
    height,
    tileWidth: 64,
    tileHeight: 32,
    ground: [],
    props: [],
    blockers: [],
    triggers: [],
    spawns: [{ id: 'default', x: 5, y: 5 }],
    markers: [],
  };
}

function simWith(options: {
  zones?: ZoneMap[];
  combat: CombatOptions;
  spawn?: { x: number; y: number };
  startingZone?: string;
}): Simulation {
  const zones = options.zones ?? [openZone('field')];
  return new Simulation({
    seed: 1,
    moveSpeedPerTick: 1,
    spawn: options.spawn ?? { x: 5, y: 5 },
    zones,
    startingZone: options.startingZone ?? zones[0]?.id,
    startingSpawn: 'default',
    bodyRadius: 0.3,
    combat: options.combat,
  });
}

function placeDummy(sim: Simulation, monsterId = 'wolf'): { x: number; y: number } {
  sim.enqueue({ type: 'spawn-monster', monsterId });
  sim.tick();
  const actor = [...sim.getState().monsters].reverse().find((candidate) => candidate.alive);
  if (!actor) throw new Error('dummy was not spawned');
  return { x: actor.x, y: actor.y };
}

function strikeAt(
  sim: Simulation,
  point: { x: number; y: number },
  style: 'melee' | 'magic' | 'ranged',
) {
  sim.enqueue({ type: 'aim', x: point.x, y: point.y });
  sim.enqueue({ type: 'attack', style });
  sim.tick();
}

describe('combat simulation', () => {
  it('deals one melee hit per cooldown and a second style on its own timer', () => {
    const sim = simWith({
      combat: {
        stats,
        rules: rules(),
        monsters: [monster({ hp: 100, damage: 0, aggroRadius: 0.1 })],
        camps: [],
        spawnSalt: 1,
        spawnGridStep: 0.5,
      },
    });
    const before = sim.getRngState();
    const point = placeDummy(sim);
    strikeAt(sim, point, 'melee');
    strikeAt(sim, point, 'melee');
    expect(sim.getState().monsters[0]?.hp).toBe(90);
    expect(sim.getRngState()).not.toBe(before);
    sim.tick();
    sim.tick();
    strikeAt(sim, point, 'melee');
    expect(sim.getState().monsters[0]?.hp).toBe(80);
    strikeAt(sim, point, 'magic');
    expect(sim.getState().monsters[0]?.hp).toBeLessThan(80);
  });

  it('heals the player when a monster dies, and not above max HP', () => {
    const healCombat = (maxHpBase: number): CombatOptions => ({
      stats,
      rules: rules({ healOnKill: 14, maxHpBase }),
      monsters: [monster({ hp: 10, damage: 0, aggroRadius: 0.1, xp: 8 })],
      camps: [],
      spawnSalt: 1,
      spawnGridStep: 0.5,
    });
    const sim = simWith({ combat: healCombat(40) });
    sim.enqueue({ type: 'set-hp', hp: 20 });
    sim.tick();
    const point = placeDummy(sim);
    expect(sim.getState().vitals.hp).toBe(20);
    strikeAt(sim, point, 'melee');
    const state = sim.getState();
    expect(state.monsters.at(-1)?.alive).toBe(false);
    expect(state.vitals.hp).toBe(34);
    expect(state.vitals.xp).toBe(8);
    expect(state.feedback.some((event) => event.kind === 'heal' && event.amount === 14)).toBe(true);

    const capped = simWith({ combat: healCombat(30) });
    capped.enqueue({ type: 'set-hp', hp: 24 });
    capped.tick();
    const cappedPoint = placeDummy(capped);
    strikeAt(capped, cappedPoint, 'melee');
    expect(capped.getState().vitals.hp).toBe(30);
  });

  it('dies at 0 HP, stops moving, and respawns at the home spawn with nothing lost', () => {
    const town = openZone('town');
    town.spawns = [{ id: 'default', x: 2, y: 2 }];
    const field = openZone('field');
    const sim = simWith({
      zones: [town, field],
      startingZone: 'town',
      combat: {
        stats,
        rules: rules(),
        monsters: [monster({ damage: 0, aggroRadius: 0.1, hp: 30, xp: 8 })],
        camps: [],
        spawnSalt: 1,
        spawnGridStep: 0.5,
      },
    });
    const home = sim.getState().player;
    sim.enqueue({ type: 'teleport', zoneId: 'field', x: 8, y: 8 });
    sim.tick();
    const point = placeDummy(sim);
    strikeAt(sim, point, 'melee');
    sim.tick();
    sim.tick();
    strikeAt(sim, point, 'melee');
    sim.tick();
    sim.tick();
    strikeAt(sim, point, 'melee');
    const xp = sim.getState().vitals.xp;
    expect(xp).toBeGreaterThan(0);
    sim.enqueue({ type: 'set-style', style: 'magic' });
    sim.enqueue({ type: 'set-hp', hp: 0 });
    sim.tick();
    expect(sim.getState().vitals.alive).toBe(false);
    expect(sim.getState().vitals.hp).toBe(0);
    const corpse = sim.getState().player;
    sim.enqueue({ type: 'move', x: 1, y: 0 });
    sim.tick();
    expect(sim.getState().player).toEqual(corpse);
    sim.enqueue({ type: 'respawn' });
    sim.tick();
    const revived = sim.getState();
    expect(revived.vitals.alive).toBe(true);
    expect(revived.vitals.hp).toBe(revived.vitals.maxHp);
    expect(revived.vitals.xp).toBe(xp);
    expect(revived.vitals.style).toBe('magic');
    expect(revived.zoneId).toBe('town');
    expect(revived.player).toEqual(home);
  });

  it('grants i-frames on dodge and ignores damage in god mode', () => {
    const camp: Shape = { kind: 'aabb', minX: 4.5, minY: 4.5, maxX: 5.5, maxY: 5.5 };
    const combat: CombatOptions = {
      stats,
      rules: rules({
        attacks: {
          ...rules().attacks,
          dodge: { id: 'dodge', cooldownTicks: 5, distance: 0.15, iframeTicks: 3 },
        },
      }),
      monsters: [
        monster({
          damage: 10,
          attackRange: 3,
          aggroRadius: 5,
          attackCooldownTicks: 1,
          moveSpeedPerTick: 0,
        }),
      ],
      camps: [{ id: 'camp', zoneId: 'field', monsterId: 'wolf', shape: camp }],
      spawnSalt: 1,
      spawnGridStep: 0.5,
    };
    const sim = simWith({ combat });
    sim.tick();
    const hit = sim.getState().vitals.hp;
    expect(hit).toBeLessThan(20);
    sim.enqueue({ type: 'dodge' });
    sim.tick();
    const during = sim.getState().vitals.hp;
    sim.tick();
    sim.tick();
    expect(sim.getState().vitals.hp).toBe(during);
    sim.tick();
    expect(sim.getState().vitals.hp).toBeLessThan(during);

    const god = simWith({ combat });
    god.enqueue({ type: 'set-god-mode', enabled: true });
    god.tick();
    const full = god.getState().vitals.hp;
    god.tick();
    god.tick();
    expect(god.getState().vitals.hp).toBe(full);
    expect(god.getState().vitals.godMode).toBe(true);
  });

  it('respawns a defeated monster at home after its timer', () => {
    const sim = simWith({
      combat: {
        stats,
        rules: rules(),
        monsters: [monster({ hp: 10, damage: 0, aggroRadius: 0.1, respawnTicks: 5 })],
        camps: [],
        spawnSalt: 1,
        spawnGridStep: 0.5,
      },
    });
    const home = placeDummy(sim);
    strikeAt(sim, home, 'melee');
    expect(sim.getState().monsters[0]?.alive).toBe(false);
    for (let step = 0; step < 4; step += 1) sim.tick();
    expect(sim.getState().monsters[0]?.alive).toBe(false);
    sim.tick();
    const revived = sim.getState().monsters[0];
    expect(revived?.alive).toBe(true);
    expect(revived?.hp).toBe(10);
    expect(revived?.x).toBeCloseTo(home.x);
    expect(revived?.y).toBeCloseTo(home.y);
  });

  it('chases, attacks, and returns home when leashed', () => {
    const field = openZone('field', 40, 40);
    const sim = simWith({
      zones: [field],
      combat: {
        stats,
        rules: rules(),
        monsters: [
          monster({
            damage: 0,
            hp: 50,
            aggroRadius: 8,
            leashRadius: 4,
            attackRange: 0.9,
            moveSpeedPerTick: 0.4,
            attackCooldownTicks: 50,
          }),
        ],
        camps: [
          {
            id: 'camp',
            zoneId: 'field',
            monsterId: 'wolf',
            shape: { kind: 'aabb', minX: 4.6, minY: 4.6, maxX: 5.4, maxY: 5.4 },
          },
        ],
        spawnSalt: 1,
        spawnGridStep: 0.4,
      },
    });
    sim.enqueue({ type: 'teleport', zoneId: 'field', x: 5, y: 8 });
    sim.tick();
    for (let step = 0; step < 20; step += 1) sim.tick();
    const chasing = sim.getState().monsters[0];
    expect(chasing?.y).toBeGreaterThan(5.5);
    expect(chasing?.ai === 'chase' || chasing?.ai === 'attack').toBe(true);
    sim.enqueue({ type: 'teleport', zoneId: 'field', x: 5, y: 30 });
    sim.tick();
    for (let step = 0; step < 40; step += 1) sim.tick();
    const home = sim.getState().monsters[0];
    expect(Math.hypot((home?.x ?? 0) - 5, (home?.y ?? 0) - 5)).toBeLessThan(1);
    expect(home?.ai === 'idle' || home?.ai === 'return').toBe(true);
  });

  it('steers around a wall to reach the player', () => {
    const field = openZone('field', 20, 16);
    field.blockers = [{ kind: 'aabb', minX: 7, minY: 3, maxX: 8, maxY: 16 }];
    field.spawns = [{ id: 'default', x: 12, y: 8 }];
    const sim = simWith({
      zones: [field],
      combat: {
        stats,
        rules: rules(),
        monsters: [
          monster({
            damage: 0,
            hp: 40,
            aggroRadius: 20,
            leashRadius: 30,
            attackRange: 1,
            moveSpeedPerTick: 0.35,
            bodyRadius: 0.25,
          }),
        ],
        camps: [
          {
            id: 'camp',
            zoneId: 'field',
            monsterId: 'wolf',
            shape: { kind: 'aabb', minX: 3, minY: 7.4, maxX: 4, maxY: 8.6 },
          },
        ],
        spawnSalt: 1,
        spawnGridStep: 0.4,
      },
    });
    const startX = sim.getState().monsters[0]?.x ?? 0;
    expect(startX).toBeLessThan(7);
    for (let step = 0; step < 160; step += 1) sim.tick();
    expect(sim.getState().monsters[0]?.x).toBeGreaterThan(8);
  });

  it('kills every monster in the zone and spawns one of each requested type', () => {
    const sim = simWith({
      combat: {
        stats,
        rules: rules({ healOnKill: 5, maxHpBase: 100 }),
        monsters: [
          monster({ hp: 8, damage: 0, aggroRadius: 0.1 }),
          monster({ id: 'slime', name: 'Slime', hp: 8, damage: 0, aggroRadius: 0.1, xp: 5 }),
        ],
        camps: [
          {
            id: 'camp',
            zoneId: 'field',
            monsterId: 'wolf',
            shape: { kind: 'aabb', minX: 4.6, minY: 4.6, maxX: 5.4, maxY: 5.4 },
          },
        ],
        spawnSalt: 1,
        spawnGridStep: 0.4,
      },
    });
    sim.enqueue({ type: 'set-hp', hp: 40 });
    sim.tick();
    sim.enqueue({ type: 'kill-all' });
    sim.tick();
    expect(sim.getState().monsters.every((actor) => !actor.alive)).toBe(true);
    expect(sim.getState().vitals.hp).toBe(45);
    sim.enqueue({ type: 'spawn-monster', monsterId: 'slime' });
    sim.tick();
    expect(sim.getState().monsters.some((actor) => actor.kind === 'slime' && actor.alive)).toBe(
      true,
    );
    expect(() => sim.enqueue({ type: 'spawn-monster', monsterId: 'dragon' })).toThrow(/monster/);
  });

  it('refills HP when a monster leashes and walks home', () => {
    const field = openZone('field', 40, 40);
    const sim = simWith({
      zones: [field],
      combat: {
        stats,
        rules: rules(),
        monsters: [
          monster({
            hp: 40,
            damage: 0,
            aggroRadius: 12,
            leashRadius: 3,
            attackRange: 0.6,
            moveSpeedPerTick: 0.5,
            attackCooldownTicks: 50,
          }),
        ],
        camps: [],
        spawnSalt: 1,
        spawnGridStep: 0.5,
      },
    });
    const point = placeDummy(sim);
    strikeAt(sim, point, 'melee');
    expect(sim.getState().monsters[0]?.hp).toBe(30);
    sim.enqueue({ type: 'teleport', zoneId: 'field', x: 5, y: 30 });
    sim.tick();
    let returned = false;
    for (let step = 0; step < 40 && !returned; step += 1) {
      sim.tick();
      const actor = sim.getState().monsters[0];
      if (actor?.ai === 'return') {
        expect(actor.hp).toBe(40);
        returned = true;
      }
    }
    expect(returned).toBe(true);
  });

  it('waits out a monster windup and lets a dodge during it avoid the hit', () => {
    const camp: Shape = { kind: 'aabb', minX: 4.5, minY: 4.5, maxX: 5.5, maxY: 5.5 };
    const combat: CombatOptions = {
      stats,
      rules: rules({
        attacks: {
          ...rules().attacks,
          dodge: { id: 'dodge', cooldownTicks: 30, distance: 0.05, iframeTicks: 4 },
        },
      }),
      monsters: [
        monster({
          damage: 10,
          attackRange: 3,
          aggroRadius: 5,
          attackCooldownTicks: 40,
          moveSpeedPerTick: 0,
          attackWindupTicks: 4,
        }),
      ],
      camps: [{ id: 'camp', zoneId: 'field', monsterId: 'wolf', shape: camp }],
      spawnSalt: 1,
      spawnGridStep: 0.5,
    };
    const winding = simWith({ combat });
    winding.tick();
    const started = winding.getState();
    expect(started.vitals.hp).toBe(20);
    expect(started.monsters[0]?.windupUntil).toBe(5);
    for (let step = 0; step < 3; step += 1) winding.tick();
    expect(winding.getState().vitals.hp).toBe(20);
    expect(winding.getState().monsters[0]?.windupUntil).toBe(5);
    winding.tick();
    expect(winding.getState().vitals.hp).toBe(10);
    expect(winding.getState().monsters[0]?.windupUntil).toBe(0);

    const dodging = simWith({ combat });
    dodging.tick();
    dodging.tick();
    dodging.enqueue({ type: 'dodge' });
    dodging.tick();
    for (let step = 0; step < 4; step += 1) dodging.tick();
    expect(dodging.getState().vitals.hp).toBe(20);
  });

  it('is deterministic for the same seed', () => {
    const combat: CombatOptions = {
      stats,
      rules: rules(),
      monsters: [monster({ moveSpeedPerTick: 0.2, aggroRadius: 8, attackRange: 0.8 })],
      camps: [
        {
          id: 'camp',
          zoneId: 'field',
          monsterId: 'wolf',
          shape: { kind: 'aabb', minX: 8, minY: 8, maxX: 10, maxY: 10 },
        },
      ],
      spawnSalt: 3,
      spawnGridStep: 0.5,
    };
    const run = () => {
      const sim = simWith({ combat, spawn: { x: 2, y: 2 } });
      for (let step = 0; step < 15; step += 1) {
        sim.enqueue({ type: 'move', x: 1, y: 0 });
        sim.tick();
      }
      return sim.getState().monsters.map((actor) => [actor.x, actor.y, actor.ai, actor.hp]);
    };
    expect(run()).toEqual(run());
  });
});

describe('shipped combat content', () => {
  it('spawns the four camps on open ground and respawns the player in town', () => {
    const external = {
      'journey-iso.tsj': JSON.parse(readFileSync('content/maps/journey-iso.tsj', 'utf8')) as Record<
        string,
        unknown
      >,
    };
    const maps = ['town', 'overworld', 'dungeon', 'wilds'].map((name) =>
      parseTiledMap(JSON.parse(readFileSync(`content/maps/${name}.tmj`, 'utf8')), external),
    );
    const content = loadShippedContent();
    const combat = combatOptionsFromContent(content, maps);
    const sim = new Simulation({
      seed: 1,
      moveSpeedPerTick: content.world.moveSpeedPerTick,
      spawn: { x: 0, y: 0 },
      zones: maps,
      startingZone: 'town',
      startingSpawn: 'default',
      bodyRadius: content.world.playerRadius,
      transitionLockTicks: content.world.transitionLockTicks,
      combat,
    });
    const started = sim.getState();
    expect(started.vitals.hp).toBe(120);
    expect(started.vitals.maxHp).toBe(120);
    expect(started.zoneId).toBe('town');
    const overworld = maps.find((map) => map.id === 'overworld');
    if (!overworld) throw new Error('missing overworld');
    const counts = { wolf: 0, boar: 0, bandit: 0, slime: 0 };
    // The dungeon has its own slime camp and the boss, and the M8 Wilds have
    // their own camps; this checks the overworld.
    const dungeonKinds = started.monsters
      .filter((actor) => actor.zoneId === 'dungeon')
      .map((actor) => actor.kind)
      .sort();
    expect(dungeonKinds).toEqual(['dungeon-boss', 'slime', 'slime', 'slime', 'slime']);
    const wilds = maps.find((map) => map.id === 'wilds');
    if (!wilds) throw new Error('missing wilds');
    const wildsCounts = { wolf: 0, boar: 0, bandit: 0, slime: 0 };
    for (const actor of started.monsters.filter((monster) => monster.zoneId === 'wilds')) {
      expect(circleHitsAny({ x: actor.x, y: actor.y }, actor.bodyRadius, wilds.blockers)).toBe(
        false,
      );
      wildsCounts[actor.kind as keyof typeof wildsCounts] += 1;
    }
    expect(wildsCounts).toEqual({ wolf: 3, boar: 2, bandit: 2, slime: 4 });
    for (const actor of started.monsters.filter(
      (monster) => monster.zoneId !== 'dungeon' && monster.zoneId !== 'wilds',
    )) {
      expect(actor.zoneId).toBe('overworld');
      expect(actor.alive).toBe(true);
      expect(circleHitsAny({ x: actor.x, y: actor.y }, actor.bodyRadius, overworld.blockers)).toBe(
        false,
      );
      counts[actor.kind as keyof typeof counts] += 1;
    }
    // M8 added the Meadow Slimes camp in the overworld's South Meadow.
    expect(counts).toEqual({ wolf: 3, boar: 2, bandit: 2, slime: 8 });
    const home = started.player;
    sim.enqueue({ type: 'teleport', zoneId: 'overworld', spawnId: 'default' });
    sim.tick();
    sim.enqueue({ type: 'set-hp', hp: 0 });
    sim.tick();
    expect(sim.getState().vitals.alive).toBe(false);
    sim.enqueue({ type: 'respawn' });
    sim.tick();
    const revived = sim.getState();
    expect(revived.zoneId).toBe('town');
    expect(revived.player).toEqual(home);
    expect(revived.vitals.hp).toBe(120);
    expect(revived.vitals.alive).toBe(true);
  });
});
