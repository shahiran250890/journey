import { describe, expect, it } from 'vitest';
import type { CombatOptions, CombatRules, MonsterDef } from './combat/types.ts';
import { zeroStats, type ProgressionRules, type Stats } from './progression.ts';
import { freshCharacterSave, parseCharacterSave } from './save/character.ts';
import { Simulation } from './simulation.ts';
import type { ZoneMap } from './world/types.ts';

const stats: Stats = { STR: 10, AGI: 10, INT: 10, VIT: 10, DEX: 10, LUK: 10 };

const progression: ProgressionRules = {
  curve: { xpForLevelTwo: 10, xpGrowthRatio: 1.2, levelCap: 4 },
  levelUpAllStats: 2,
  freePointsPerLevel: 5,
  refillHpOnLevelUp: true,
  levelUpFlashTicks: 8,
};

function combatRules(patch: Partial<CombatRules> = {}): CombatRules {
  return {
    minDamage: 1,
    hurtFlashTicks: 2,
    feedbackTicks: 8,
    homeArrive: 0.4,
    critChancePerLuk: 0.004,
    critMultiplier: 1.5,
    maxHpBase: 40,
    maxHpPerVit: 8,
    defencePerVit: 0.4,
    healOnKill: 0,
    attacks: {
      melee: {
        id: 'basic-melee-attack',
        baseDamage: 6,
        stat: 'STR',
        statScale: 0.8,
        cooldownTicks: 1,
        reach: 0.6,
        radius: 0.8,
      },
      magic: {
        id: 'basic-magic-attack',
        baseDamage: 8,
        stat: 'INT',
        statScale: 0.7,
        cooldownTicks: 1,
        speedPerTick: 2,
        radius: 0.3,
        splashRadius: 0,
        range: 8,
        lifetimeTicks: 6,
      },
      ranged: {
        id: 'basic-ranged-attack',
        baseDamage: 4,
        stat: 'AGI',
        statScale: 0.6,
        cooldownTicks: 1,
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
    damage: 9,
    defence: 0,
    attackRange: 1.2,
    attackCooldownTicks: 2,
    aggroRadius: 6,
    leashRadius: 10,
    moveSpeedPerTick: 0,
    bodyRadius: 0.3,
    respawnTicks: 5,
    count: 1,
    xp: 10,
    attackWindupTicks: 0,
    ...patch,
  };
}

function field(): ZoneMap {
  return {
    id: 'field',
    width: 20,
    height: 20,
    tileWidth: 64,
    tileHeight: 32,
    ground: [],
    props: [],
    blockers: [],
    triggers: [],
    spawns: [
      { id: 'default', x: 5, y: 5 },
      { id: 'gate', x: 8, y: 2 },
    ],
    markers: [],
  };
}

function combat(monsters: MonsterDef[]): CombatOptions {
  return {
    stats,
    rules: combatRules(),
    monsters,
    camps: [],
    spawnSalt: 1,
    spawnGridStep: 0.5,
  };
}

function simWith(monsters: MonsterDef[]): Simulation {
  return new Simulation({
    seed: 1,
    moveSpeedPerTick: 1,
    spawn: { x: 5, y: 5 },
    zones: [field()],
    startingZone: 'field',
    startingSpawn: 'default',
    bodyRadius: 0.3,
    combat: combat(monsters),
    progression,
  });
}

describe('leveling', () => {
  it('levels from XP, adds 2 to every stat, grants 5 points, and refills HP', () => {
    const sim = simWith([monster({ damage: 0, aggroRadius: 0.1, xp: 0 })]);
    sim.enqueue({ type: 'set-hp', hp: 40 });
    sim.tick();
    expect(sim.getState().vitals.hp).toBe(40);
    sim.enqueue({ type: 'grant-xp', amount: 9 });
    sim.tick();
    expect(sim.getState().progress.level).toBe(1);
    expect(sim.getState().vitals.hp).toBe(40);
    sim.enqueue({ type: 'grant-xp', amount: 1 });
    sim.tick();
    const state = sim.getState();
    expect(state.progress.level).toBe(2);
    expect(state.progress.stats).toEqual({ STR: 12, AGI: 12, INT: 12, VIT: 12, DEX: 12, LUK: 12 });
    expect(state.progress.unspent).toBe(5);
    expect(state.progress.allocated).toEqual(zeroStats());
    expect(state.vitals.xp).toBe(10);
    expect(state.progress.xpIntoLevel).toBe(0);
    expect(state.progress.xpForNext).toBe(12);
    expect(state.progress.atCap).toBe(false);
    expect(state.vitals.maxHp).toBe(136);
    expect(state.vitals.hp).toBe(136);
    expect(state.progress.levelUpUntil).toBeGreaterThan(state.tick - 1);
    expect(state.feedback.some((event) => event.kind === 'level-up' && event.amount === 2)).toBe(
      true,
    );
  });

  it('stops at the cap and keeps the leftover XP', () => {
    const sim = simWith([monster({ damage: 0, aggroRadius: 0.1, xp: 0 })]);
    sim.enqueue({ type: 'grant-xp', amount: 56 });
    sim.tick();
    const state = sim.getState();
    expect(state.progress.level).toBe(4);
    expect(state.progress.atCap).toBe(true);
    expect(state.progress.xpForNext).toBe(0);
    expect(state.progress.xpIntoLevel).toBe(20);
    expect(state.progress.stats.STR).toBe(16);
    expect(state.progress.unspent).toBe(15);
    expect(
      state.feedback.filter((event) => event.kind === 'level-up').map((event) => event.amount),
    ).toEqual([2, 3, 4]);
  });

  it('spends a kill’s XP through the same curve', () => {
    const sim = simWith([monster({ hp: 1, damage: 0, aggroRadius: 0.1, xp: 10 })]);
    sim.enqueue({ type: 'set-hp', hp: 30 });
    sim.tick();
    sim.enqueue({ type: 'spawn-monster', monsterId: 'wolf' });
    sim.tick();
    const wolf = sim.getState().monsters.find((actor) => actor.alive);
    if (!wolf) throw new Error('wolf was not spawned');
    sim.enqueue({ type: 'aim', x: wolf.x, y: wolf.y });
    sim.enqueue({ type: 'attack', style: 'melee' });
    sim.tick();
    expect(sim.getState().progress.level).toBe(2);
    expect(sim.getState().vitals.hp).toBe(136);
  });

  it('holds points until confirm and will not spend more than the pool', () => {
    const sim = simWith([monster({ damage: 0, aggroRadius: 0.1, xp: 0 })]);
    expect(() => sim.enqueue({ type: 'allocate', points: { ...zeroStats(), STR: 1 } })).toThrow(
      /unspent/,
    );
    sim.enqueue({ type: 'grant-xp', amount: 10 });
    sim.tick();
    sim.enqueue({ type: 'set-hp', hp: 50 });
    sim.tick();
    sim.enqueue({ type: 'allocate', points: { ...zeroStats(), STR: 3 } });
    sim.tick();
    expect(sim.getState().progress.stats.STR).toBe(15);
    expect(sim.getState().progress.allocated.STR).toBe(3);
    expect(sim.getState().progress.unspent).toBe(2);
    expect(sim.getState().vitals.hp).toBe(50);
    sim.enqueue({ type: 'allocate', points: { ...zeroStats(), VIT: 1 } });
    sim.tick();
    expect(sim.getState().vitals.hp).toBe(50);
    expect(sim.getState().vitals.maxHp).toBe(144);
    expect(sim.getState().progress.unspent).toBe(1);
    expect(() => sim.enqueue({ type: 'allocate', points: { ...zeroStats(), LUK: 2 } })).toThrow(
      /unspent/,
    );
  });

  it('uses the new stats for melee damage and for defence', () => {
    const sim = simWith([monster({ hp: 100, damage: 0, aggroRadius: 0.1, xp: 0 })]);
    sim.enqueue({ type: 'grant-xp', amount: 10 });
    sim.tick();
    sim.enqueue({ type: 'spawn-monster', monsterId: 'wolf' });
    sim.tick();
    const wolf = sim.getState().monsters.find((actor) => actor.alive);
    if (!wolf) throw new Error('wolf was not spawned');
    sim.enqueue({ type: 'aim', x: wolf.x, y: wolf.y });
    sim.enqueue({ type: 'attack', style: 'melee' });
    sim.tick();
    const damaged = sim.getState().monsters.find((actor) => actor.id === wolf.id);
    expect(damaged?.hp).toBe(84);

    const bitten = simWith([monster({ damage: 9, attackCooldownTicks: 2 })]);
    bitten.enqueue({ type: 'spawn-monster', monsterId: 'wolf' });
    bitten.tick();
    expect(bitten.getState().vitals.hp).toBe(115);
    bitten.enqueue({ type: 'grant-xp', amount: 10 });
    bitten.tick();
    expect(bitten.getState().vitals.hp).toBe(136);
    bitten.tick();
    bitten.tick();
    expect(bitten.getState().vitals.hp).toBe(132);
  });

  it('sets a level from the curve and keeps level and XP across death', () => {
    const sim = simWith([monster({ damage: 0, aggroRadius: 0.1, xp: 0 })]);
    sim.enqueue({ type: 'set-style', style: 'ranged' });
    sim.enqueue({ type: 'set-level', level: 3 });
    sim.tick();
    expect(sim.getState().progress.level).toBe(3);
    expect(sim.getState().progress.stats.DEX).toBe(14);
    expect(sim.getState().progress.unspent).toBe(10);
    expect(sim.getState().vitals.xp).toBe(22);
    expect(sim.getState().vitals.maxHp).toBe(152);
    sim.enqueue({ type: 'set-level', level: 99 });
    sim.tick();
    expect(sim.getState().progress.level).toBe(4);
    sim.enqueue({ type: 'set-hp', hp: 0 });
    sim.tick();
    const xp = sim.getState().vitals.xp;
    const level = sim.getState().progress.level;
    sim.enqueue({ type: 'respawn' });
    sim.tick();
    const revived = sim.getState();
    expect(revived.vitals.alive).toBe(true);
    expect(revived.vitals.xp).toBe(xp);
    expect(revived.progress.level).toBe(level);
    expect(revived.vitals.style).toBe('ranged');
    expect(revived.zoneId).toBe('field');
  });

  it('round-trips a placed character through restore', () => {
    const sim = simWith([monster({ damage: 0, aggroRadius: 0.1, xp: 0 })]);
    sim.enqueue({ type: 'grant-xp', amount: 10 });
    sim.enqueue({ type: 'set-style', style: 'magic' });
    sim.tick();
    sim.enqueue({ type: 'allocate', points: { ...zeroStats(), INT: 2 } });
    sim.enqueue({ type: 'teleport', zoneId: 'field', x: 3, y: 4 });
    sim.tick();
    const save = sim.toSave();
    expect(parseCharacterSave(save, progression)).toEqual(save);
    const next = simWith([monster({ damage: 0, aggroRadius: 0.1, xp: 0 })]);
    next.restore(save);
    const restored = next.getState();
    expect(restored.progress.level).toBe(2);
    expect(restored.progress.stats.INT).toBe(14);
    expect(restored.progress.unspent).toBe(3);
    expect(restored.vitals.style).toBe('magic');
    expect(restored.vitals.xp).toBe(10);
    expect(restored.player.x).toBeCloseTo(3);
    expect(restored.player.y).toBeCloseTo(4);
    expect(restored.vitals.hp).toBe(restored.vitals.maxHp);
    const fresh = freshCharacterSave();
    next.restore(fresh);
    expect(next.getState().progress.level).toBe(1);
    expect(next.getState().progress.stats.STR).toBe(10);
    expect(next.getState().player.x).toBeCloseTo(3);
    expect(next.getState().player.y).toBeCloseTo(4);
  });

  it('saves HP, revives a dead character in town, and migrates a save with no HP to full', () => {
    const sim = simWith([monster({ damage: 0, aggroRadius: 0.1, xp: 0 })]);
    sim.enqueue({ type: 'set-hp', hp: 40 });
    sim.tick();
    const wounded = sim.toSave();
    expect(wounded.hp).toBe(40);
    expect(wounded.alive).toBe(true);
    const next = simWith([monster({ damage: 0, aggroRadius: 0.1, xp: 0 })]);
    next.restore(wounded);
    expect(next.getState().vitals.hp).toBe(40);
    expect(next.getState().vitals.alive).toBe(true);

    sim.enqueue({ type: 'set-hp', hp: 0 });
    sim.tick();
    const dead = sim.toSave();
    expect(dead.alive).toBe(false);
    const revived = simWith([monster({ damage: 0, aggroRadius: 0.1, xp: 0 })]);
    revived.restore({ ...dead, zoneId: 'field', x: 9, y: 9, placed: true });
    expect(revived.getState().vitals.alive).toBe(true);
    expect(revived.getState().vitals.hp).toBe(revived.getState().vitals.maxHp);
    expect(revived.getState().player).toEqual({ x: 5, y: 5 });

    const legacy = { ...wounded, hp: null };
    const healed = simWith([monster({ damage: 0, aggroRadius: 0.1, xp: 0 })]);
    healed.restore(legacy);
    expect(healed.getState().vitals.hp).toBe(healed.getState().vitals.maxHp);
  });

  it('drops a saved position that is blocked or outside the map', () => {
    const blocked = new Simulation({
      seed: 1,
      moveSpeedPerTick: 1,
      spawn: { x: 5, y: 5 },
      zones: [
        {
          ...field(),
          blockers: [{ kind: 'aabb', minX: 1, minY: 1, maxX: 2, maxY: 2 }],
        },
      ],
      startingZone: 'field',
      startingSpawn: 'default',
      bodyRadius: 0.3,
      combat: combat([monster({ damage: 0, aggroRadius: 0.1, xp: 0 })]),
      progression,
    });
    const save = blocked.toSave();
    blocked.restore({ ...save, placed: true, x: 1.5, y: 1.5 });
    expect(blocked.getState().player).toEqual({ x: 5, y: 5 });
    blocked.restore({ ...save, placed: true, x: -4, y: 5 });
    expect(blocked.getState().player).toEqual({ x: 5, y: 5 });
    blocked.restore({ ...save, placed: true, x: 8, y: 8 });
    expect(blocked.getState().player.x).toBeCloseTo(8);
    expect(blocked.getState().player.y).toBeCloseTo(8);
  });

  it('resets a wiped character to level 1 on the home spawn', () => {
    const sim = simWith([monster({ damage: 0, aggroRadius: 0.1, xp: 0 })]);
    sim.enqueue({ type: 'grant-xp', amount: 10 });
    sim.enqueue({ type: 'teleport', zoneId: 'field', x: 8, y: 3 });
    sim.tick();
    expect(sim.getState().progress.level).toBe(2);
    sim.resetToNewCharacter();
    const state = sim.getState();
    expect(state.progress.level).toBe(1);
    expect(state.progress.unspent).toBe(0);
    expect(state.progress.stats.STR).toBe(10);
    expect(state.vitals.xp).toBe(0);
    expect(state.vitals.hp).toBe(state.vitals.maxHp);
    expect(state.vitals.alive).toBe(true);
    expect(state.player).toEqual({ x: 5, y: 5 });
    expect(state.zoneId).toBe('field');
  });
});
