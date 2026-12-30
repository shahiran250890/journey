import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { classRulesFromContent } from './classes/rules.ts';
import { combatOptionsFromContent } from './combat/setup.ts';
import { spawnCampMonsters } from './combat/spawn.ts';
import { loadShippedContent } from './content/shipped.ts';
import { rollHiddenMount, type HiddenDungeonRules } from './hiddenDungeon.ts';
import { lootRulesFromContent, rarityTiersForZone, rollDrop } from './loot/roll.ts';
import { mountRulesFromContent, mountSpeedMultiplier } from './mounts.ts';
import { progressionRulesFromContent } from './progression.ts';
import { questRulesFromContent } from './quests/setup.ts';
import type { MountGrade } from './quests/types.ts';
import { SeededRng } from './rng.ts';
import {
  CHARACTER_SAVE_VERSION,
  characterMigrations,
  parseCharacterSave,
} from './save/character.ts';
import { importRefsFromContent, unusableSaveReason } from './save/importRefs.ts';
import { applyMigrations } from './save/migrate.ts';
import { exportSaveFile, readSaveFile } from './save/slots.ts';
import { Simulation, type Command } from './simulation.ts';
import { circleHitsAny } from './world/collision.ts';
import { parseTiledMap } from './world/tiled.ts';

const content = loadShippedContent();
if (!content.hiddenDungeon) throw new Error('hidden dungeon content missing');
const hidden: HiddenDungeonRules = content.hiddenDungeon;
const external = {
  'journey-iso.tsj': JSON.parse(readFileSync('content/maps/journey-iso.tsj', 'utf8')) as Record<
    string,
    unknown
  >,
};
const maps = ['town', 'overworld', 'dungeon', 'wilds', 'hidden-dungeon'].map((name) =>
  parseTiledMap(JSON.parse(readFileSync('content/maps/' + name + '.tmj', 'utf8')), external),
);
const rules = progressionRulesFromContent(content.progression, content.combat.feedbackTicks);
const loot = lootRulesFromContent(content);
const TIER_IDS = ['common', 'rare', 'epic', 'legendary', 'mythical', 'unique'];

function map(id: string) {
  const found = maps.find((candidate) => candidate.id === id);
  if (!found) throw new Error('missing map ' + id);
  return found;
}

function world(seed = 10, hiddenRules: HiddenDungeonRules = hidden): Simulation {
  const sim = new Simulation({
    seed,
    moveSpeedPerTick: content.world.moveSpeedPerTick,
    spawn: { x: 0, y: 0 },
    zones: maps,
    startingZone: 'town',
    startingSpawn: 'default',
    bodyRadius: content.world.playerRadius,
    transitionLockTicks: content.world.transitionLockTicks,
    combat: combatOptionsFromContent(content, maps),
    progression: rules,
    loot,
    quests: questRulesFromContent(content, maps),
    classes: classRulesFromContent(content),
    mounts: mountRulesFromContent(content),
    hiddenDungeon: hiddenRules,
  });
  sim.enqueue({ type: 'set-god-mode', enabled: true });
  sim.tick();
  return sim;
}

function run(sim: Simulation, ticks = 1): void {
  for (let i = 0; i < ticks; i += 1) sim.tick();
}

function command(sim: Simulation, ...commands: Command[]): void {
  for (const c of commands) sim.enqueue(c);
  run(sim);
}

function at(sim: Simulation, zoneId: string, x: number, y: number): void {
  command(sim, { type: 'teleport', zoneId, x, y });
  run(sim, 20);
}

function move(sim: Simulation, x: number, y: number, ticks: number): void {
  for (let i = 0; i < ticks; i += 1) {
    sim.enqueue({ type: 'move', x, y });
    sim.tick();
  }
}

function travel(sim: Simulation, x: number, y: number, destination: string): void {
  for (let i = 0; i < 80; i += 1) {
    sim.enqueue({ type: 'move', x, y });
    sim.tick();
    if (sim.getState().zoneId === destination) return;
  }
  throw new Error('did not reach ' + destination);
}

function inside(seed = 10, hiddenRules: HiddenDungeonRules = hidden): Simulation {
  const sim = world(seed, hiddenRules);
  command(sim, { type: 'teleport', zoneId: 'hidden-dungeon', spawnId: 'default' });
  run(sim, 20);
  return sim;
}

function withDrop(grade: 'rare' | 'epic' | 'legendary' | null): HiddenDungeonRules {
  const copy = structuredClone(hidden);
  return {
    ...copy,
    mountDrops: {
      ...copy.mountDrops,
      grades:
        grade === null
          ? []
          : copy.mountDrops.grades
              .filter((drop) => drop.grade === grade)
              .map((drop) => ({ ...drop, chance: copy.mountDrops.chanceScale })),
    },
  };
}

describe('M10 hidden dungeon entrance and travel', () => {
  it('is proposed content at the reserved site, with a clue nearby', () => {
    expect(hidden.status).toBe('proposed');
    const wilds = map('wilds');
    const clue = wilds.markers.find((marker) => marker.kind === 'hidden-clue');
    const entrance = wilds.markers.find((marker) => marker.kind === 'hidden-entrance');
    expect(wilds.markers.some((marker) => marker.id === hidden.entrance.siteMarker)).toBe(true);
    expect(entrance).toMatchObject({ x: 34.5, y: 5 });
    expect(clue).toBeDefined();
    if (!clue || !entrance) return;
    expect(Math.hypot(clue.x - entrance.x, clue.y - entrance.y)).toBeLessThan(6);
    expect(circleHitsAny(clue, 0.28, wilds.blockers)).toBe(false);

    const sim = world();
    expect(sim.hiddenEntranceView()).toBeNull();
    at(sim, 'wilds', clue.x, clue.y);
    expect(sim.hiddenEntranceView()).toEqual({
      open: false,
      nearEntrance: false,
      nearClue: true,
      clue: hidden.entrance.clue,
      lowLevel: true,
    });
    command(sim, { type: 'open-hidden-dungeon' });
    expect(sim.getState().hiddenDungeonOpen).toBe(false);
  });

  it('stays sealed until opened, then lets the player walk in and back out', () => {
    const sim = world();
    at(sim, 'wilds', 34.5, 7);
    move(sim, 0, -1, 30);
    expect(sim.getState().zoneId).toBe('wilds');
    expect(sim.getState().hiddenDungeonOpen).toBe(false);

    // Opening while standing on the threshold does not pull the player straight in.
    command(sim, { type: 'open-hidden-dungeon' });
    run(sim, 20);
    expect(sim.getState().hiddenDungeonOpen).toBe(true);
    expect(sim.getState().zoneId).toBe('wilds');
    move(sim, 0, 1, 10);
    expect(sim.getState().zoneId).toBe('wilds');
    travel(sim, 0, -1, 'hidden-dungeon');
    expect(sim.getState().zoneId).toBe('hidden-dungeon');
    expect(sim.getState().player).toEqual({ x: 9, y: 18.8 });
    run(sim, 20);
    expect(sim.getState().zoneId).toBe('hidden-dungeon');

    travel(sim, 0, 1, 'wilds');
    expect(sim.getState().zoneId).toBe('wilds');
    expect(sim.getState().player.x).toBeCloseTo(35, 5);
    expect(sim.getState().player.y).toBeCloseTo(7.3, 5);
    run(sim, 20);
    expect(sim.getState().zoneId).toBe('wilds');
    expect(sim.getState().hiddenDungeonOpen).toBe(true);

    at(sim, 'wilds', 34.5, 7);
    travel(sim, 0, -1, 'hidden-dungeon');
    expect(sim.getState().zoneId).toBe('hidden-dungeon');
  });

  it('has two connected chambers, eight monsters and no boss', () => {
    const zone = map('hidden-dungeon');
    expect([zone.width, zone.height]).toEqual([18, 22]);
    expect(hidden.monsters.counts).toEqual({ slime: 2, wolf: 2, bandit: 2, boar: 2 });
    expect(zone.triggers.map((trigger) => [trigger.targetZone, trigger.targetSpawn])).toEqual([
      ['wilds', 'from-hidden-dungeon'],
    ]);
    expect(content.world.zones.find((z) => z.id === 'hidden-dungeon')?.role).toBe('dungeon');
    const sim = world();
    const monsters = sim.getState().monsters.filter((m) => m.zoneId === 'hidden-dungeon');
    expect(monsters.map((m) => m.kind).sort()).toEqual([
      'bandit',
      'bandit',
      'boar',
      'boar',
      'slime',
      'slime',
      'wolf',
      'wolf',
    ]);
    expect(monsters.some((m) => m.boss)).toBe(false);

    const start = zone.spawns[0];
    if (!start) throw new Error('no start');
    const key = (x: number, y: number) => x + ',' + y;
    const queue = [[Math.floor(start.x), Math.floor(start.y)]];
    const seen = new Set(queue.map(([x, y]) => key(x ?? 0, y ?? 0)));
    for (let i = 0; i < queue.length; i += 1) {
      const [x = 0, y = 0] = queue[i] ?? [];
      for (const [dx, dy] of [
        [1, 0],
        [-1, 0],
        [0, 1],
        [0, -1],
      ] as const) {
        const nx = x + dx;
        const ny = y + dy;
        if (nx < 0 || ny < 0 || nx >= zone.width || ny >= zone.height) continue;
        if (seen.has(key(nx, ny))) continue;
        if (circleHitsAny({ x: nx + 0.5, y: ny + 0.5 }, 0.28, zone.blockers)) continue;
        seen.add(key(nx, ny));
        queue.push([nx, ny]);
      }
    }
    for (const m of monsters) {
      expect(seen.has(key(Math.floor(m.x), Math.floor(m.y))), m.id).toBe(true);
    }
    expect(seen.has(key(9, 19))).toBe(true);
  });
});

describe('M10 monsters', () => {
  it('scales the M9 monsters and is stronger than every regular boss-dungeon monster', () => {
    const sim = world();
    const monsters = sim.getState().monsters;
    const cave = monsters.filter((m) => m.zoneId === 'dungeon' && !m.boss);
    const scaled = monsters.filter((m) => m.zoneId === 'hidden-dungeon');
    expect(cave.length).toBeGreaterThan(0);
    const caveSlime = cave.find((m) => m.kind === 'slime');
    expect(caveSlime).toMatchObject({ maxHp: 24, damage: 6.5 });
    const expected: Record<string, [number, number, number]> = {
      slime: [43.2, 9.75, 2],
      wolf: [70.2, 14.55, 2],
      bandit: [100.8, 21, 4],
      boar: [138.6, 25.95, 5],
    };
    for (const m of scaled) {
      expect([m.maxHp, m.damage, m.defence]).toEqual(expected[m.kind]);
      expect(m.hp).toBe(m.maxHp);
      for (const other of cave.filter((c) => c.kind === m.kind)) {
        expect(m.maxHp).toBeGreaterThan(other.maxHp);
        expect(m.damage).toBeGreaterThan(other.damage);
        expect(m.defence).toBeGreaterThan(other.defence);
      }
    }
    for (const other of cave) {
      const def = content.monsters.types.find((d) => d.id === other.kind);
      expect(other.maxHp).toBe(def?.hp);
      expect(other.damage).toBe(def?.damage);
      expect(other.defence).toBe(def?.defence);
    }

    // Respawned and debug-spawned monsters keep the scaling.
    at(sim, 'hidden-dungeon', 9, 18.8);
    command(sim, { type: 'kill-all' });
    run(sim, 300);
    const respawned = sim.getState().monsters.filter((m) => m.zoneId === 'hidden-dungeon');
    expect(respawned).toHaveLength(8);
    for (const m of respawned) {
      expect(m.alive).toBe(true);
      expect([m.maxHp, m.damage, m.defence]).toEqual(expected[m.kind]);
    }
    command(sim, { type: 'spawn-monster', monsterId: 'slime' });
    const last = sim.getState().monsters[sim.getState().monsters.length - 1];
    expect(last).toMatchObject({ zoneId: 'hidden-dungeon', maxHp: 43.2, damage: 9.75, defence: 2 });
  });

  it('leaves monster positions in the existing zones unchanged', () => {
    const oldMaps = maps.filter((m) => m.id !== 'hidden-dungeon');
    const old = combatOptionsFromContent(content, oldMaps);
    const now = combatOptionsFromContent(content, maps);
    const before = spawnCampMonsters(
      old.monsters,
      old.camps,
      new Map(oldMaps.map((m) => [m.id, m])),
      42,
      old.spawnSalt,
      old.spawnGridStep,
    );
    const after = spawnCampMonsters(
      now.monsters,
      now.camps,
      new Map(maps.map((m) => [m.id, m])),
      42,
      now.spawnSalt,
      now.spawnGridStep,
      now.zoneScaling,
    );
    expect(after.filter((m) => m.zoneId !== 'hidden-dungeon')).toEqual(before);
  });
});

describe('M10 loot table', () => {
  it('sets the hidden dungeon table and keeps the global table elsewhere', () => {
    const weights = (zone: string | undefined) =>
      rarityTiersForZone(loot, zone).map((tier) => [tier.id, tier.weight / 100]);
    expect(weights('hidden-dungeon')).toEqual([
      ['common', 30],
      ['rare', 30],
      ['epic', 25],
      ['legendary', 11],
      ['mythical', 3.5],
      ['unique', 0.5],
    ]);
    for (const zone of [undefined, 'town', 'overworld', 'dungeon', 'wilds']) {
      expect(weights(zone)).toEqual([
        ['common', 55],
        ['rare', 28],
        ['epic', 12],
        ['legendary', 4],
        ['mythical', 0.9],
        ['unique', 0.1],
      ]);
    }
  });

  it('matches each table in seeded rolls', () => {
    const n = 40_000;
    const expected: Record<string, number[]> = {
      'hidden-dungeon': [30, 30, 25, 11, 3.5, 0.5],
      dungeon: [55, 28, 12, 4, 0.9, 0.1],
      wilds: [55, 28, 12, 4, 0.9, 0.1],
      overworld: [55, 28, 12, 4, 0.9, 0.1],
    };
    let next = 0;
    for (const [zoneId, table] of Object.entries(expected)) {
      const rng = new SeededRng(202610);
      const counts = new Map<string, number>();
      for (let i = 0; i < n; i += 1) {
        const item = rollDrop({
          rules: loot,
          rng,
          monsterId: 'slime',
          luk: loot.lukBaseline,
          multiplier: 1,
          forcedRarity: null,
          nextId: () => 'item-' + String((next += 1)),
          guarantee: true,
          zoneId,
        });
        if (!item) throw new Error('no item');
        counts.set(item.rarity, (counts.get(item.rarity) ?? 0) + 1);
      }
      TIER_IDS.forEach((id, index) => {
        const p = (table[index] ?? 0) / 100;
        const tolerance = 5 * Math.sqrt((p * (1 - p)) / n);
        expect(Math.abs((counts.get(id) ?? 0) / n - p), zoneId + ' ' + id).toBeLessThan(tolerance);
      });
      if (zoneId === 'hidden-dungeon') {
        const high = TIER_IDS.slice(2).reduce((sum, id) => sum + (counts.get(id) ?? 0), 0);
        expect(Math.abs(high / n - 0.4)).toBeLessThan(0.015);
      }
    }
  }, 30_000);

  it('uses the zone table for drops from actual monster kills', () => {
    const sample = (zoneId: string): number => {
      let total = 0;
      let high = 0;
      for (let seed = 1; seed <= 60; seed += 1) {
        const sim = world(seed, withDrop(null));
        // Stand at the far end of the zone so drops are less likely to be picked up.
        const first = sim.getState().monsters.find((m) => m.zoneId === zoneId && !m.boss);
        if (!first) throw new Error('no monster');
        command(sim, {
          type: 'teleport',
          zoneId,
          spawnId: zoneId === 'wilds' ? 'from-hidden-dungeon' : 'default',
        });
        command(sim, { type: 'clear-inventory' }, { type: 'set-drop-rate', multiplier: 1000 });
        command(sim, { type: 'kill-all' });
        run(sim, 3);
        const s = sim.getState();
        const items = [...s.items, ...s.ground.map((g) => g.item)];
        for (const item of items) {
          if (typeof item !== 'object') continue;
          total += 1;
          if (!['common', 'rare'].includes(item.rarity)) high += 1;
        }
      }
      expect(total).toBeGreaterThan(100);
      return high / total;
    };
    const hiddenHigh = sample('hidden-dungeon');
    const wildHigh = sample('wilds');
    const caveHigh = sample('dungeon');
    // The boss dungeon also drops boss items, at Epic or better.
    expect(caveHigh).toBeLessThan(hiddenHigh - 0.08);
    expect(hiddenHigh).toBeGreaterThan(0.32);
    expect(hiddenHigh).toBeLessThan(0.52);
    expect(wildHigh).toBeGreaterThan(0.1);
    expect(wildHigh).toBeLessThan(0.27);
  }, 30_000);
});

describe('M10 mount drops', () => {
  it('drops Rare, Epic and Legendary at the proposed rates, higher grades rarer', () => {
    const rng = new SeededRng(1010);
    const n = 100_000;
    const counts = { rare: 0, epic: 0, legendary: 0 } as Record<string, number>;
    for (let i = 0; i < n; i += 1) {
      const drop = rollHiddenMount(hidden, rng);
      if (drop) counts[drop.grade] = (counts[drop.grade] ?? 0) + 1;
    }
    const want = { rare: 0.04, epic: 0.015, legendary: 0.005 };
    for (const [grade, p] of Object.entries(want)) {
      expect(Math.abs((counts[grade] ?? 0) / n - p), grade).toBeLessThan(
        5 * Math.sqrt((p * (1 - p)) / n),
      );
    }
    expect(counts['rare'] ?? 0).toBeGreaterThan(counts['epic'] ?? 0);
    expect(counts['epic'] ?? 0).toBeGreaterThan(counts['legendary'] ?? 0);
  });

  it('drops mounts from hidden dungeon kills only, including for a player with no mount', () => {
    const sim = world(3, withDrop('rare'));
    at(sim, 'wilds', 4.5, 15.5);
    command(sim, { type: 'kill-all' });
    run(sim, 2);
    expect(sim.getState().mountGrade).toBeNull();
    expect(sim.getState().mountDropEffect).toBeNull();

    at(sim, 'hidden-dungeon', 9, 18.8);
    command(sim, { type: 'kill-all' });
    expect(sim.getState().mountGrade).toBe('rare');
    expect(sim.getState().mounted).toBe(false);
    expect(sim.getState().mountDropEffect).toMatchObject({
      zoneId: 'hidden-dungeon',
      grade: 'rare',
    });
    expect(sim.getState().notices.some((notice) => notice.text.includes('Mount drop: Rare'))).toBe(
      true,
    );

    // With the shipped rates, the same seeds give the same natural drops.
    const natural = () => {
      const grades: (MountGrade | null)[] = [];
      for (let seed = 1; seed <= 30; seed += 1) {
        const s = inside(seed);
        command(s, { type: 'kill-all' });
        grades.push(s.getState().mountGrade);
      }
      return grades;
    };
    const first = natural();
    expect(natural()).toEqual(first);
    expect(first.some((grade) => grade !== null)).toBe(true);
    expect(first.some((grade) => grade === null)).toBe(true);
  });

  it('upgrades for a higher grade and converts equal or lower drops into gold', () => {
    const sim = inside();
    const baseHp = sim.getState().vitals.maxHp;
    command(sim, { type: 'set-mount-grade', grade: 'common' });
    command(sim, { type: 'debug-hidden-mount', grade: 'epic' });
    expect(sim.getState().mountGrade).toBe('epic');
    expect(sim.getState().vitals.maxHp).toBe(baseHp + 24);
    const gold = sim.getState().gold;
    command(sim, { type: 'debug-hidden-mount', grade: 'epic' });
    expect(sim.getState().mountGrade).toBe('epic');
    expect(sim.getState().gold).toBe(gold + 80);
    command(sim, { type: 'debug-hidden-mount', grade: 'rare' });
    expect(sim.getState().mountGrade).toBe('epic');
    expect(sim.getState().gold).toBe(gold + 120);
    command(sim, { type: 'debug-hidden-mount', grade: 'legendary' });
    expect(sim.getState().mountGrade).toBe('legendary');
    expect(sim.getState().vitals.maxHp).toBe(baseHp + 32);
    command(sim, { type: 'debug-hidden-mount', grade: 'legendary' });
    expect(sim.getState().gold).toBe(gold + 280);
    expect(sim.getState().items).toHaveLength(0);

    const boss = sim.getState().monsters.find((m) => m.boss);
    const reference = world();
    command(reference, { type: 'set-mount-grade', grade: 'legendary' });
    expect(boss?.maxHp).toBe(reference.getState().monsters.find((m) => m.boss)?.maxHp);
    const mounts = mountRulesFromContent(content);
    expect(mountSpeedMultiplier(mounts, sim.getState().mountGrade, true, 1.12)).toBeCloseTo(1.96);
    expect(mountSpeedMultiplier(mounts, sim.getState().mountGrade, true, 2)).toBe(2);
  });

  it('keeps the M9 boss scaling after a dropped upgrade', () => {
    const plain = world();
    const sim = inside();
    command(sim, { type: 'debug-hidden-mount', grade: 'rare' });
    const hp = (s: Simulation) => s.getState().monsters.find((m) => m.boss)?.maxHp ?? 0;
    expect(hp(sim)).toBe(Math.round(hp(plain) * 1.1));
  });

  it('can require an existing mount when configured', () => {
    const forced = withDrop('rare');
    const sim = inside(10, {
      ...forced,
      mountDrops: { ...forced.mountDrops, requiresExistingMount: true },
    });
    command(sim, { type: 'kill-all' });
    expect(sim.getState().mountGrade).toBeNull();
  });

  it('auto-dismounts on entering and blocks summoning until the player leaves', () => {
    const sim = world();
    at(sim, 'wilds', 34.5, 7);
    command(sim, { type: 'set-mount-grade', grade: 'common' });
    command(sim, { type: 'open-hidden-dungeon' });
    command(sim, { type: 'toggle-mount' });
    expect(sim.getState().mounted).toBe(true);
    travel(sim, 0, -1, 'hidden-dungeon');
    expect(sim.getState().zoneId).toBe('hidden-dungeon');
    expect(sim.getState().mounted).toBe(false);
    command(sim, { type: 'toggle-mount' });
    expect(sim.getState().mounted).toBe(false);

    run(sim, 20);
    travel(sim, 0, 1, 'wilds');
    expect(sim.getState().zoneId).toBe('wilds');
    expect(sim.getState().mounted).toBe(false);
    command(sim, { type: 'toggle-mount' });
    expect(sim.getState().mounted).toBe(true);
  });
});

describe('M10 save version 11', () => {
  function v10(sim: Simulation): Record<string, unknown> {
    const data: Record<string, unknown> = { ...sim.toSave(), revision: 10 };
    delete data['hiddenDungeonOpen'];
    return data;
  }

  it('migrates version 10 with a closed entrance and keeps the old mount and location', () => {
    expect(CHARACTER_SAVE_VERSION).toBe(11);
    const sim = world();
    at(sim, 'wilds', 34.5, 9);
    command(sim, { type: 'set-mount-grade', grade: 'common' });
    command(sim, { type: 'toggle-mount' });
    const old = v10(sim);
    const migrated = applyMigrations({ version: 10, data: old }, characterMigrations, 11);
    expect(migrated.version).toBe(11);
    expect(migrated.data).toEqual({ ...old, revision: 11, hiddenDungeonOpen: false });

    const back = readSaveFile(exportSaveFile({ version: 10, data: old }, new Date()), rules);
    if (!back.ok) throw new Error(back.reason);
    const loaded = world();
    loaded.restore(back.save);
    expect(loaded.getState()).toMatchObject({
      zoneId: 'wilds',
      hiddenDungeonOpen: false,
      mountGrade: 'common',
      mounted: true,
    });

    const bad = readSaveFile(
      exportSaveFile({ version: 10, data: { ...old, zoneId: 'hidden-dungeon' } }, new Date()),
      rules,
    );
    expect(bad.ok).toBe(false);
  });

  it('round-trips a save made inside the hidden dungeon', () => {
    const sim = world();
    at(sim, 'wilds', 34.5, 7);
    command(sim, { type: 'open-hidden-dungeon' });
    const outside = world();
    outside.restore(parseCharacterSave(sim.toSave(), rules));
    expect(outside.getState()).toMatchObject({ zoneId: 'wilds', hiddenDungeonOpen: true });

    move(sim, 0, -1, 30);
    command(sim, { type: 'debug-hidden-mount', grade: 'epic' });
    run(sim, 20);
    move(sim, 0, -1, 5);
    const save = sim.toSave();
    expect(save).toMatchObject({
      revision: 11,
      zoneId: 'hidden-dungeon',
      hiddenDungeonOpen: true,
      mountGrade: 'epic',
      mounted: false,
    });
    expect(unusableSaveReason(save, importRefsFromContent(content))).toBeNull();
    const back = readSaveFile(exportSaveFile({ version: 11, data: save }, new Date()), rules);
    if (!back.ok) throw new Error(back.reason);
    const loaded = world();
    loaded.restore(back.save);
    expect(loaded.getState().zoneId).toBe('hidden-dungeon');
    expect(loaded.getState().player).toEqual(sim.getState().player);
    expect(loaded.getState().mountGrade).toBe('epic');
    expect(loaded.getState().hiddenDungeonOpen).toBe(true);
    expect(loaded.getState().mountDropEffect).toBeNull();
    command(loaded, { type: 'toggle-mount' });
    expect(loaded.getState().mounted).toBe(false);
    run(loaded, 20);
    move(loaded, 0, 1, 40);
    expect(loaded.getState().zoneId).toBe('wilds');
  });

  it('refuses damaged hidden dungeon state on import and load', () => {
    const save = inside().toSave();
    const invalid: Record<string, unknown>[] = [
      { ...save, hiddenDungeonOpen: false },
      { ...save, hiddenDungeonOpen: 'true' },
      { ...save, hiddenDungeonOpen: 1 },
      { ...save, hiddenDungeonOpen: null },
    ];
    const missing: Record<string, unknown> = { ...save };
    delete missing['hiddenDungeonOpen'];
    invalid.push(missing);
    for (const data of invalid) {
      expect(() => parseCharacterSave(data, rules)).toThrow();
      expect(readSaveFile(exportSaveFile({ version: 11, data }, new Date()), rules).ok).toBe(false);
    }
    const refs = importRefsFromContent(content);
    expect(unusableSaveReason({ ...save, hiddenDungeonOpen: false }, refs)).toContain(
      'hidden dungeon',
    );
    expect(unusableSaveReason({ ...save, zoneId: 'unknown-dungeon' }, refs)).toContain(
      'unknown zone',
    );
  });
});
