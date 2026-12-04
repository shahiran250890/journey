import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { loadShippedContent } from '../content/shipped.ts';
import { lootRulesFromContent, rollBossLoot } from '../loot/roll.ts';
import { RARITY_IDS } from '../loot/types.ts';
import { progressionRulesFromContent } from '../progression.ts';
import { questRulesFromContent } from '../quests/setup.ts';
import { SeededRng } from '../rng.ts';
import { Simulation, type WorldState } from '../simulation.ts';
import { parseTiledMap } from '../world/tiled.ts';
import { bossPattern, freshBossState, nextBossAttack } from './boss.ts';
import { bossFromContent, combatOptionsFromContent } from './setup.ts';
import type { MonsterActor } from './types.ts';

const content = loadShippedContent();
const external = {
  'journey-iso.tsj': JSON.parse(readFileSync('content/maps/journey-iso.tsj', 'utf8')) as Record<
    string,
    unknown
  >,
};
const maps = ['town', 'overworld', 'dungeon'].map((name) =>
  parseTiledMap(JSON.parse(readFileSync(`content/maps/${name}.tmj`, 'utf8')), external),
);
const bossDef = bossFromContent(content, maps).boss;

function world(seed = 11): Simulation {
  return new Simulation({
    seed,
    moveSpeedPerTick: content.world.moveSpeedPerTick,
    spawn: { x: 0, y: 0 },
    zones: maps,
    startingZone: 'town',
    startingSpawn: 'default',
    bodyRadius: content.world.playerRadius,
    transitionLockTicks: content.world.transitionLockTicks,
    combat: combatOptionsFromContent(content, maps),
    progression: progressionRulesFromContent(content.progression, content.combat.feedbackTicks),
    loot: lootRulesFromContent(content),
    quests: questRulesFromContent(content, maps),
  });
}

function boss(state: WorldState): MonsterActor {
  const found = state.monsters.find((monster) => monster.boss);
  if (!found) throw new Error('no boss');
  return found;
}

function idle(sim: Simulation, ticks: number): void {
  for (let index = 0; index < ticks; index += 1) {
    sim.enqueue({ type: 'move', x: 0, y: 0 });
    sim.tick();
  }
}

/** Puts the player in the boss room close enough to wake it. */
function engage(sim: Simulation): void {
  if (!bossDef) throw new Error('no boss');
  sim.enqueue({ type: 'teleport', zoneId: 'dungeon', spawnId: 'boss-room' });
  sim.tick();
  sim.enqueue({
    type: 'teleport',
    zoneId: 'dungeon',
    x: bossDef.home.x,
    y: bossDef.home.y + 2.5,
  });
  sim.tick();
}

function waitFor(sim: Simulation, done: (state: WorldState) => boolean, limit = 400): void {
  for (let tick = 0; tick < limit; tick += 1) {
    if (done(sim.getState())) return;
    idle(sim, 1);
  }
  throw new Error('condition never held');
}

describe('dungeon boss', () => {
  it('ships one boss in the dungeon with proposed, schema-checked numbers', () => {
    expect(bossDef).toBeDefined();
    if (!bossDef) return;
    expect(bossDef.zoneId).toBe('dungeon');
    expect(bossDef.name).toBe('Cave Warden');
    expect(bossPattern(bossDef, 1)).toEqual(['cleave', 'cleave', 'slam']);
    expect(bossPattern(bossDef, 2)).toContain('spikes');
    const state = freshBossState();
    expect(nextBossAttack(bossDef, state)).toBe('cleave');
    state.patternIndex = 2;
    expect(nextBossAttack(bossDef, state)).toBe('slam');
    const bosses = world()
      .getState()
      .monsters.filter((monster) => monster.boss);
    expect(bosses).toHaveLength(1);
    expect(bosses[0]?.hp).toBe(bossDef.hp);
  });

  it('sleeps until the player comes within aggro range, then announces itself', () => {
    const sim = world();
    sim.enqueue({ type: 'teleport', zoneId: 'dungeon', spawnId: 'default' });
    idle(sim, 30);
    expect(boss(sim.getState()).boss?.engaged).toBe(false);
    engage(sim);
    idle(sim, 1);
    expect(boss(sim.getState()).boss?.engaged).toBe(true);
    expect(sim.getState().notices.some((notice) => /awakens/.test(notice.text))).toBe(true);
  });

  it('telegraphs every attack and hits only a player still inside the circle', () => {
    const sim = world();
    engage(sim);
    waitFor(sim, (state) => state.telegraphs.length > 0);
    const mark = sim.getState().telegraphs[0];
    if (!mark) throw new Error('no telegraph');
    expect(mark.attack).toBe('cleave');
    expect(mark.landTick - mark.startTick).toBe(bossDef?.attacks.cleave.windupTicks);
    expect(mark.damage).toBe(bossDef?.attacks.cleave.damage);
    const hpBefore = sim.getState().vitals.hp;
    waitFor(sim, (state) => state.tick > mark.landTick);
    const inside =
      Math.hypot(sim.getState().player.x - mark.x, sim.getState().player.y - mark.y) <= mark.radius;
    expect(inside).toBe(true);
    expect(sim.getState().vitals.hp).toBeLessThan(hpBefore);

    // A fresh fight: walk straight away from the boss during the windup.
    const dodge = world();
    engage(dodge);
    waitFor(dodge, (state) => state.telegraphs.length > 0);
    const second = dodge.getState().telegraphs[0];
    if (!second) throw new Error('no telegraph');
    const hp = dodge.getState().vitals.hp;
    while (dodge.getState().tick <= second.landTick) {
      dodge.enqueue({ type: 'move', x: 0, y: 1 });
      dodge.tick();
    }
    const away = dodge.getState().player;
    expect(Math.hypot(away.x - second.x, away.y - second.y)).toBeGreaterThan(second.radius);
    expect(dodge.getState().vitals.hp).toBe(hp);
  });

  it('enters phase two once at half HP: roar, faster pattern, spikes at the player', () => {
    if (!bossDef) throw new Error('no boss');
    const sim = world();
    sim.enqueue({ type: 'set-god-mode', enabled: true });
    engage(sim);
    idle(sim, 2);
    sim.enqueue({ type: 'set-boss-hp', hp: Math.floor(bossDef.hp * 0.5) });
    idle(sim, 2);
    const enraged = boss(sim.getState());
    expect(enraged.boss?.phase).toBe(2);
    expect(enraged.boss?.roarUntil).toBeGreaterThan(sim.getState().tick);
    expect(sim.getState().notices.some((notice) => /enraged/.test(notice.text))).toBe(true);
    // Healing it back above half does not undo phase two.
    sim.enqueue({ type: 'set-boss-hp', hp: bossDef.hp });
    idle(sim, 2);
    expect(boss(sim.getState()).boss?.phase).toBe(2);
    const seen = new Set<string>();
    for (let tick = 0; tick < 400; tick += 1) {
      for (const mark of sim.getState().telegraphs) seen.add(mark.attack);
      idle(sim, 1);
    }
    expect(seen.has('spikes')).toBe(true);
    // Debug phase 1 restores the boss to full health in phase one.
    sim.enqueue({ type: 'set-boss-phase', phase: 1 });
    idle(sim, 1);
    expect(boss(sim.getState()).boss?.phase).toBe(1);
    expect(boss(sim.getState()).hp).toBe(bossDef.hp);
  });

  it('fights the same way for the same seed', () => {
    const trace = (seed: number) => {
      const sim = world(seed);
      sim.enqueue({ type: 'set-god-mode', enabled: true });
      engage(sim);
      sim.enqueue({ type: 'set-boss-phase', phase: 2 });
      const lines: string[] = [];
      for (let tick = 0; tick < 300; tick += 1) {
        sim.enqueue({ type: 'move', x: Math.sin(tick / 9), y: Math.cos(tick / 13) });
        sim.tick();
        const state = sim.getState();
        const warden = boss(state);
        lines.push(
          `${warden.x.toFixed(4)},${warden.y.toFixed(4)},${warden.boss?.casting ?? '-'}|` +
            state.telegraphs.map((mark) => `${mark.x.toFixed(4)}:${mark.y.toFixed(4)}`).join(';'),
        );
      }
      return lines;
    };
    expect(trace(5)).toEqual(trace(5));
  });

  it('resets to full health when the player dies or leaves the hall', () => {
    if (!bossDef) throw new Error('no boss');
    const sim = world();
    engage(sim);
    idle(sim, 2);
    sim.enqueue({ type: 'set-boss-hp', hp: 100 });
    idle(sim, 1);
    expect(boss(sim.getState()).hp).toBe(100);
    sim.enqueue({ type: 'set-hp', hp: 0 });
    idle(sim, 2);
    expect(sim.getState().vitals.alive).toBe(false);
    const reset = boss(sim.getState());
    expect(reset.hp).toBe(bossDef.hp);
    expect(reset.boss?.engaged).toBe(false);
    expect(reset.boss?.phase).toBe(1);
    expect(sim.getState().telegraphs).toEqual([]);
    // Death sends the player to town with nothing lost.
    sim.enqueue({ type: 'respawn' });
    idle(sim, 1);
    expect(sim.getState().zoneId).toBe('town');

    engage(sim);
    idle(sim, 2);
    sim.enqueue({ type: 'set-boss-hp', hp: 100 });
    idle(sim, 1);
    sim.enqueue({ type: 'teleport', zoneId: 'dungeon', spawnId: 'default' });
    idle(sim, 2);
    expect(boss(sim.getState()).hp).toBe(bossDef.hp);
    expect(boss(sim.getState()).boss?.engaged).toBe(false);
  });

  it('drops its own guaranteed loot and respawns only after the player leaves', () => {
    if (!bossDef) throw new Error('no boss');
    const sim = world();
    engage(sim);
    idle(sim, 2);
    sim.enqueue({ type: 'kill-boss' });
    idle(sim, 2);
    const state = sim.getState();
    expect(boss(state).alive).toBe(false);
    expect(state.world.bossDefeated).toBe(true);
    expect(state.world.bossKills).toBe(1);
    const drops = state.ground.filter((drop) => drop.zoneId === 'dungeon');
    const table = content.loot.bossLoot['dungeon-boss'];
    expect(drops).toHaveLength(table.items);
    for (const drop of drops) {
      expect(RARITY_IDS.indexOf(drop.item.rarity)).toBeGreaterThanOrEqual(
        RARITY_IDS.indexOf(table.minRarity),
      );
    }
    expect(state.notices.some((notice) => /defeated/.test(notice.text))).toBe(true);
    idle(sim, bossDef.respawnTicks + 5);
    expect(boss(sim.getState()).alive).toBe(false);
    sim.enqueue({ type: 'teleport', zoneId: 'town', spawnId: 'default' });
    idle(sim, 2);
    expect(boss(sim.getState()).alive).toBe(true);
    expect(boss(sim.getState()).hp).toBe(bossDef.hp);
  });

  it('rolls boss loot deterministically with a rarity floor and no class change', () => {
    const rules = lootRulesFromContent(content);
    const roll = (seed: number) => {
      let serial = 0;
      return rollBossLoot({
        rules,
        rng: new SeededRng(seed),
        bossId: 'dungeon-boss',
        luk: 10,
        forcedRarity: null,
        nextId: () => `item-${(serial += 1)}`,
      });
    };
    expect(roll(3)).toEqual(roll(3));
    for (let seed = 1; seed <= 200; seed += 1) {
      const items = roll(seed);
      expect(items).toHaveLength(2);
      for (const item of items) {
        expect(RARITY_IDS.indexOf(item.rarity)).toBeGreaterThanOrEqual(RARITY_IDS.indexOf('rare'));
        expect(item.baseId).not.toBe('class-change');
      }
    }
    expect(
      rollBossLoot({
        rules,
        rng: new SeededRng(1),
        bossId: 'no-such-boss',
        luk: 10,
        forcedRarity: null,
        nextId: () => 'x',
      }),
    ).toEqual([]);
  });
});
