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
import type { BossDef, MonsterActor } from './types.ts';
import { contentSchema } from '../content/schema.ts';
import { circleHitsAny } from '../world/collision.ts';

const content = loadShippedContent();
const external = {
  'journey-iso.tsj': JSON.parse(readFileSync('content/maps/journey-iso.tsj', 'utf8')) as Record<
    string,
    unknown
  >,
};
const maps = ['town', 'overworld', 'dungeon', 'wilds'].map((name) =>
  parseTiledMap(JSON.parse(readFileSync(`content/maps/${name}.tmj`, 'utf8')), external),
);
const bossDef = bossFromContent(content, maps).boss;

function dungeon() {
  const found = maps.find((map) => map.id === 'dungeon');
  if (!found) throw new Error('no dungeon');
  return found;
}

function world(seed = 11, patch: Partial<BossDef> = {}): Simulation {
  const combat = combatOptionsFromContent(content, maps);
  if (combat.boss) combat.boss = { ...combat.boss, ...patch };
  return new Simulation({
    seed,
    moveSpeedPerTick: content.world.moveSpeedPerTick,
    spawn: { x: 0, y: 0 },
    zones: maps,
    startingZone: 'town',
    startingSpawn: 'default',
    bodyRadius: content.world.playerRadius,
    transitionLockTicks: content.world.transitionLockTicks,
    combat,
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

interface LandedHit {
  attack: string;
  base: number;
  taken: number;
  /** Taken plus the player's defence: the boss's scaled damage, before mitigation. */
  raw: number;
}

function playerDefence(state: WorldState): number {
  const vit = state.progress.stats.VIT + state.gear.stats.VIT;
  return vit * content.combat.player.defencePerVit;
}

/** Standing still, collects the next `count` boss hits on the player. */
function landedHits(sim: Simulation, count: number): LandedHit[] {
  const hits: LandedHit[] = [];
  let lastHp = sim.getState().vitals.hp;
  for (let tick = 0; tick < 3000 && hits.length < count; tick += 1) {
    const due = sim
      .getState()
      .telegraphs.filter((mark) => mark.landTick === sim.getState().tick + 1);
    idle(sim, 1);
    const hp = sim.getState().vitals.hp;
    if (hp < lastHp) {
      const mark = due[0];
      hits.push({
        attack: mark?.attack ?? 'unknown',
        base: mark?.damage ?? 0,
        taken: lastHp - hp,
        raw: lastHp - hp + playerDefence(sim.getState()),
      });
    }
    lastHp = hp;
  }
  return hits;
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

  it('locks the boss HP and damage level when a fight starts, until it resets (minor fix)', () => {
    if (!bossDef?.levelScaling) throw new Error('no level scaling');
    const scaling = bossDef.levelScaling;
    const sim = world();
    sim.enqueue({ type: 'set-level', level: 10 });
    idle(sim, 2);
    const hp10 = Math.round(bossDef.hp * (1 + scaling.hpPerLevel * 9));
    expect(boss(sim.getState()).maxHp).toBe(hp10);
    engage(sim);
    // Every boss hit the standing player takes, by attack, before and after a level-up.
    const before = landedHits(sim, 2);
    sim.enqueue({ type: 'set-level', level: 15 });
    idle(sim, 1);
    expect(boss(sim.getState()).boss?.engaged).toBe(true);
    expect(boss(sim.getState()).maxHp).toBe(hp10);
    const after = landedHits(sim, 3);
    const scale10 = 1 + scaling.damagePerLevel * 9;
    const scale15 = 1 + scaling.damagePerLevel * 14;
    const close = (value: number, target: number) => Math.abs(value - target) <= 1;
    expect(before.length).toBe(2);
    expect(after.length).toBe(3);
    for (const hit of before) expect(close(hit.raw, hit.base * scale10)).toBe(true);
    for (const hit of after) {
      expect(close(hit.raw, hit.base * scale10)).toBe(true);
      expect(hit.raw).toBeLessThan(hit.base * scale15 - 1);
    }
    // Once the fight resets (boss back asleep at full HP) it takes the new level.
    sim.enqueue({ type: 'teleport', zoneId: 'town', spawnId: 'default' });
    idle(sim, 3);
    const hp15 = Math.round(bossDef.hp * (1 + scaling.hpPerLevel * 14));
    expect(boss(sim.getState()).boss?.engaged).toBe(false);
    expect(boss(sim.getState()).maxHp).toBe(hp15);
    // Level 1 is the shipped number.
    const low = world();
    idle(low, 2);
    expect(boss(low.getState()).maxHp).toBe(bossDef.hp);
  });

  it('follows a slam with an aftershock ring one dodge cannot cover (M6 QA balance)', () => {
    const after = bossDef?.attacks.slam.aftershock;
    if (!bossDef || !after) throw new Error('no aftershock');
    const sim = world();
    engage(sim);
    waitFor(sim, (state) => state.telegraphs.some((mark) => mark.attack === 'slam'), 600);
    const slam = sim.getState().telegraphs.find((mark) => mark.attack === 'slam');
    const wave = sim.getState().telegraphs.find((mark) => mark.attack === 'shockwave');
    if (!slam || !wave) throw new Error('no slam or aftershock');
    expect(wave.landTick - slam.landTick).toBe(after.delayTicks);
    expect(wave.radius).toBe(after.radius);
    expect(wave.radius).toBeGreaterThan(slam.radius);
    // Dodge the slam on cue: the aftershock lands before the dodge is ready again.
    const dodge = content.combat.attacks.dodge;
    expect(after.delayTicks).toBeGreaterThan(dodge.iframeTicks);
    expect(after.delayTicks).toBeLessThan(dodge.cooldownTicks);
    while (sim.getState().tick < slam.landTick - 3) idle(sim, 1);
    sim.enqueue({ type: 'dodge' });
    sim.tick();
    const hp = sim.getState().vitals.hp;
    waitFor(sim, (state) => state.tick > slam.landTick);
    expect(sim.getState().vitals.hp).toBe(hp);
    waitFor(sim, (state) => state.tick > wave.landTick);
    expect(sim.getState().vitals.hp).toBeLessThan(hp);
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
    expect(boss(sim.getState()).hp).toBe(boss(sim.getState()).maxHp);
  });

  it('rolls boss loot deterministically with a rarity floor and a 5% Epic+ Class Change', () => {
    const rules = lootRulesFromContent(content);
    expect(rules.classChangeEnabled).toBe(true);
    expect(rules.classChangeBossChance).toBe(500);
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
    let classChanges = 0;
    const trials = 4000;
    for (let seed = 1; seed <= trials; seed += 1) {
      const items = roll(seed);
      const gear = items.filter((item) => item.baseId !== 'class-change');
      expect(gear).toHaveLength(2);
      for (const item of gear) {
        expect(RARITY_IDS.indexOf(item.rarity)).toBeGreaterThanOrEqual(RARITY_IDS.indexOf('rare'));
      }
      const extra = items.filter((item) => item.baseId === 'class-change');
      expect(extra.length).toBeLessThanOrEqual(1);
      for (const item of extra) {
        classChanges += 1;
        expect(item.slot).toBe('consumable');
        expect(item.lines).toEqual([]);
        expect(item.passive).toBeNull();
        expect(RARITY_IDS.indexOf(item.rarity)).toBeGreaterThanOrEqual(RARITY_IDS.indexOf('epic'));
      }
    }
    // 5% of 4000 is 200; sigma is about 13.8.
    expect(Math.abs(classChanges - trials * 0.05)).toBeLessThan(70);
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

  it("covers the player's longest reach with its aggro and keeps the leash longer", () => {
    if (!bossDef) throw new Error('no boss');
    const attacks = content.combat.attacks;
    const reach = Math.max(
      attacks.ranged.range + attacks.ranged.radius + attacks.ranged.splashRadius,
      attacks.magic.range + attacks.magic.radius + attacks.magic.splashRadius,
    );
    expect(bossDef.aggroRadius).toBeGreaterThanOrEqual(reach + bossDef.bodyRadius);
    expect(bossDef.leashRadius).toBeGreaterThan(bossDef.aggroRadius);
    // From past the leash the player cannot reach the boss at home at all.
    expect(bossDef.leashRadius - reach - bossDef.bodyRadius).toBeGreaterThan(0);
    // Content with the old 5.5 aggro is rejected.
    const raw = JSON.parse(readFileSync('content/boss.json', 'utf8')) as Record<string, unknown>;
    const shipped = { ...content, boss: { ...raw, aggroRadius: 5.5 } };
    const parsed = contentSchema.safeParse(shipped);
    expect(parsed.success).toBe(false);
  });

  it('wakes on any damage, even from beyond its aggro range (QA p7)', () => {
    if (!bossDef) throw new Error('no boss');
    // A short aggro isolates the rule: the player shoots from 6.9 tiles.
    const sim = world(5, { aggroRadius: 3 });
    sim.enqueue({ type: 'set-level', level: 3 });
    sim.tick();
    sim.enqueue({ type: 'teleport', zoneId: 'dungeon', x: 10, y: 11.9 });
    idle(sim, 2);
    expect(boss(sim.getState()).boss?.engaged).toBe(false);
    let woke = -1;
    for (let tick = 0; tick < 200 && woke < 0; tick += 1) {
      const warden = boss(sim.getState());
      sim.enqueue({ type: 'aim', x: warden.x, y: warden.y });
      sim.enqueue({ type: 'attack', style: 'ranged' });
      sim.tick();
      if (boss(sim.getState()).boss?.engaged) woke = tick;
    }
    expect(woke).toBeGreaterThanOrEqual(0);
    expect(boss(sim.getState()).hp).toBeLessThan(boss(sim.getState()).maxHp);
    expect(sim.getState().notices.some((notice) => /awakens/.test(notice.text))).toBe(true);
    // It comes for the player and attacks: the kill is no longer free.
    const hp = sim.getState().vitals.hp;
    waitFor(sim, (state) => state.vitals.hp < hp, 600);
  });

  it('never keeps damage dealt from past the leash (QA leash cheese)', () => {
    if (!bossDef) throw new Error('no boss');
    // A short leash puts the player past it while still in arrow range.
    const sim = world(5, { aggroRadius: 3, leashRadius: 4 });
    sim.enqueue({ type: 'teleport', zoneId: 'dungeon', x: 10, y: 11.9 });
    idle(sim, 2);
    let worst = 0;
    let hits = 0;
    for (let tick = 0; tick < 300; tick += 1) {
      const warden = boss(sim.getState());
      sim.enqueue({ type: 'aim', x: warden.x, y: warden.y });
      sim.enqueue({ type: 'attack', style: 'ranged' });
      sim.tick();
      const after = boss(sim.getState());
      if (after.hp < after.maxHp) hits += 1;
      worst = Math.max(worst, after.maxHp - after.hp);
      expect(after.boss?.engaged).toBe(false);
    }
    // Hits land, but each one is healed by the next step: nothing accumulates.
    expect(hits).toBeGreaterThan(0);
    expect(worst).toBeLessThan(30);
    idle(sim, 2);
    expect(boss(sim.getState()).hp).toBe(bossDef.hp);
    expect(boss(sim.getState()).alive).toBe(true);
  });

  it('heals fully when the player runs past the leash mid-fight (documented)', () => {
    if (!bossDef) throw new Error('no boss');
    const sim = world();
    engage(sim);
    idle(sim, 2);
    sim.enqueue({ type: 'set-boss-hp', hp: 250 });
    idle(sim, 2);
    expect(boss(sim.getState()).boss?.phase).toBe(2);
    // The corridor mouth into the entry hall is past the 11.5 leash.
    sim.enqueue({ type: 'teleport', zoneId: 'dungeon', x: 10, y: 17.5 });
    idle(sim, 2);
    const reset = boss(sim.getState());
    expect(reset.hp).toBe(bossDef.hp);
    expect(reset.boss?.phase).toBe(1);
    expect(reset.boss?.engaged).toBe(false);
    expect(reset.x).toBe(bossDef.home.x);
    expect(reset.y).toBe(bossDef.home.y);
  });

  it('keeps a dead boss dead across a save, and loads the player outside the hall', () => {
    if (!bossDef) throw new Error('no boss');
    const sim = world();
    engage(sim);
    idle(sim, 2);
    sim.enqueue({ type: 'kill-boss' });
    idle(sim, 100);
    const save = sim.toSave();
    expect(save.zoneId).toBe('dungeon');
    expect(save.world.bossRespawnTicks).toBeGreaterThan(bossDef.respawnTicks - 110);
    expect(save.world.bossRespawnTicks).toBeLessThanOrEqual(bossDef.respawnTicks - 90);
    const next = world();
    next.restore(save);
    idle(next, 1);
    const state = next.getState();
    expect(boss(state).alive).toBe(false);
    // Saved inside the Warden's Hall: loaded at the dungeon entrance instead.
    const entry = maps.find((map) => map.id === 'dungeon')?.spawns.find((s) => s.id === 'default');
    expect(state.zoneId).toBe('dungeon');
    expect(state.player.x).toBeCloseTo(entry?.x ?? 0, 5);
    expect(state.player.y).toBeCloseTo(entry?.y ?? 0, 5);
    // It stays dead for the rest of its timer, then returns once the player is out.
    idle(next, bossDef.respawnTicks);
    expect(boss(next.getState()).alive).toBe(false);
    next.enqueue({ type: 'teleport', zoneId: 'town', spawnId: 'default' });
    idle(next, 2);
    expect(boss(next.getState()).alive).toBe(true);

    // A save outside the hall keeps its position, and a live boss saves no timer.
    const live = world();
    live.enqueue({ type: 'teleport', zoneId: 'dungeon', x: 10, y: 20 });
    idle(live, 2);
    const kept = live.toSave();
    expect(kept.world.bossRespawnTicks).toBe(0);
    const again = world();
    again.restore(kept);
    idle(again, 1);
    expect(again.getState().player.y).toBeCloseTo(20, 5);
    expect(boss(again.getState()).alive).toBe(true);
  });
  it('saves boss drops on the ground, so a reload right after the kill keeps them (QA leftover c)', () => {
    const sim = world();
    sim.enqueue({ type: 'teleport', zoneId: 'dungeon', spawnId: 'default' });
    idle(sim, 2);
    sim.enqueue({ type: 'kill-boss' });
    idle(sim, 2);
    const drops = sim.getState().ground;
    expect(drops.length).toBeGreaterThanOrEqual(2);
    const save = sim.toSave();
    expect(save.ground.map((drop) => drop.item)).toEqual(drops.map((drop) => drop.item));
    const life = content.loot.dropLifetimeTicks;
    for (const drop of save.ground) {
      expect(drop.ticksLeft).toBeGreaterThan(life - 5);
      expect(drop.ticksLeft).toBeLessThanOrEqual(life);
    }
    const next = world();
    next.restore(save);
    const restored = next.getState().ground;
    expect(restored.map((drop) => [drop.zoneId, drop.x, drop.y, drop.item])).toEqual(
      drops.map((drop) => [drop.zoneId, drop.x, drop.y, drop.item]),
    );
    // The reloaded drops keep only the lifetime they had left.
    idle(next, (save.ground[0]?.ticksLeft ?? 0) + 1);
    expect(next.getState().ground).toHaveLength(0);
    // New items never reuse a saved id.
    next.enqueue({ type: 'grant-loot' });
    idle(next, 1);
    const ids = new Set(drops.map((drop) => drop.item.instanceId));
    for (const item of next.getState().items) expect(ids.has(item.instanceId)).toBe(false);
  });

  it('charges a player who keeps their distance: a marked lane, a rush, then a shockwave', () => {
    if (!bossDef) throw new Error('no boss');
    const sim = world();
    engage(sim);
    // Stand still five tiles south of the boss: inside charge range.
    sim.enqueue({
      type: 'teleport',
      zoneId: 'dungeon',
      x: bossDef.home.x,
      y: bossDef.home.y + 5,
    });
    sim.tick();
    waitFor(sim, (state) => state.telegraphs.some((mark) => mark.attack === 'charge'));
    const state = sim.getState();
    const lane = state.telegraphs.filter((mark) => mark.attack === 'charge');
    const wave = state.telegraphs.find((mark) => mark.attack === 'shockwave');
    if (!wave) throw new Error('no shockwave');
    const charge = bossDef.charge;
    expect(lane.length).toBeGreaterThan(1);
    expect(new Set(lane.map((mark) => mark.group)).size).toBe(1);
    expect(lane[0]?.landTick).toBe(lane[0]!.startTick + charge.windupTicks);
    expect(wave.landTick).toBe(lane[0]!.landTick + charge.shockwave.delayTicks);
    expect(wave.radius).toBe(charge.shockwave.radius);
    const hp = state.vitals.hp;
    waitFor(sim, (next) => next.tick >= lane[0]!.landTick);
    // The rush lands once, however many lane circles cover the player.
    const afterRush = sim.getState();
    const rushHits = afterRush.feedback.filter(
      (event) =>
        event.kind === 'damage' &&
        event.tick === lane[0]!.landTick &&
        event.zoneId === 'dungeon' &&
        event.x === afterRush.player.x,
    );
    expect(rushHits.length).toBeLessThanOrEqual(1);
    expect(afterRush.vitals.hp).toBeLessThan(hp);
    expect(hp - afterRush.vitals.hp).toBeLessThanOrEqual(charge.damage);
    // It stopped where the lane ended, inside its leash.
    const moved = boss(afterRush);
    // One chase step may follow on the landing tick.
    expect(Math.hypot(moved.x - wave.x, moved.y - wave.y)).toBeLessThan(0.2);
    expect(Math.hypot(moved.x - bossDef.home.x, moved.y - bossDef.home.y)).toBeLessThanOrEqual(
      bossDef.leashRadius,
    );
    expect(circleHitsAny(moved, bossDef.bodyRadius, dungeon().blockers)).toBe(false);
  });

  it('throws a boulder volley at range, one at a time, each marked ahead of the player', () => {
    if (!bossDef) throw new Error('no boss');
    const volley = bossDef.volley;
    // Charge parked on a long cooldown so the volley is what we see.
    const sim = world(11, {
      charge: { ...bossDef.charge, cooldownTicks: 100_000, minRange: 50, maxRange: 60 },
    });
    engage(sim);
    sim.enqueue({ type: 'teleport', zoneId: 'dungeon', x: bossDef.home.x, y: bossDef.home.y + 6 });
    sim.tick();
    waitFor(sim, (state) => state.telegraphs.some((mark) => mark.attack === 'boulder'));
    const first = sim.getState().telegraphs.find((mark) => mark.attack === 'boulder');
    if (!first) throw new Error('no boulder');
    expect(first.landTick - first.startTick).toBe(volley.windupTicks);
    expect(first.radius).toBe(volley.radius);
    const thrown = new Set<string>();
    const hp = sim.getState().vitals.hp;
    for (
      let tick = 0;
      tick < volley.intervalTicks * volley.count + volley.windupTicks + 2;
      tick += 1
    ) {
      for (const mark of sim.getState().telegraphs)
        if (mark.attack === 'boulder') thrown.add(mark.id);
      idle(sim, 1);
    }
    expect(thrown.size).toBe(volley.count);
    // Standing still, every boulder lands on the player: a dodge covers one, not three.
    expect(hp - sim.getState().vitals.hp).toBeGreaterThanOrEqual(volley.count * 5);
  });

  it('hits a bot that circles at 4.5 to 6.5 tiles and dodges every marked circle on cue (QA p9b)', () => {
    if (!bossDef) throw new Error('no boss');
    for (const hold of [4.5, 6.5]) {
      const sim = world(5);
      sim.enqueue({ type: 'set-level', level: 5 });
      sim.tick();
      sim.enqueue({
        type: 'allocate',
        points: { STR: 0, AGI: sim.getState().progress.unspent, INT: 0, VIT: 0, DEX: 0, LUK: 0 },
      });
      sim.tick();
      sim.enqueue({ type: 'teleport', zoneId: 'dungeon', x: 10, y: 9 });
      sim.tick();
      let lastDodge = -99;
      let hitsInPhaseOne = 0;
      let hits = 0;
      let lastHp = sim.getState().vitals.hp;
      for (let tick = 0; tick < 6000; tick += 1) {
        const state = sim.getState();
        const warden = boss(state);
        if (!warden.alive || !state.vitals.alive) break;
        const dx = state.player.x - warden.x;
        const dy = state.player.y - warden.y;
        const distance = Math.hypot(dx, dy) || 1;
        const rx = dx / distance;
        const ry = dy / distance;
        // Keep inside the hall, away from the four pillars.
        let fx = 0;
        let fy = 0;
        const { x: px, y: py } = state.player;
        if (px < 5) fx += (5 - px) * 1.2;
        if (px > 15) fx -= (px - 15) * 1.2;
        if (py < 4.5) fy += (4.5 - py) * 1.2;
        if (py > 9.5) fy -= (py - 9.5) * 1.2;
        for (const [qx, qy] of [
          [4, 4],
          [14, 4],
          [4, 9],
          [14, 9],
        ] as const) {
          const d = Math.hypot(px - qx - 0.5, py - qy - 0.5);
          if (d < 2.2) {
            fx += ((px - qx - 0.5) / d) * (2.2 - d) * 2;
            fy += ((py - qy - 0.5) / d) * (2.2 - d) * 2;
          }
        }
        let tx = -ry;
        let ty = rx;
        if (tx * fx + ty * fy < 0) {
          tx = -tx;
          ty = -ty;
        }
        const k = distance < hold ? (hold - distance) * 0.9 : -(distance - hold) * 0.25;
        const mx = tx + fx + rx * k;
        const my = ty + fy + ry * k;
        const length = Math.hypot(mx, my) || 1;
        sim.enqueue({ type: 'move', x: mx / length, y: my / length });
        sim.enqueue({ type: 'aim', x: warden.x, y: warden.y });
        sim.enqueue({ type: 'attack', style: 'ranged' });
        const covered = state.telegraphs.some(
          (mark) =>
            Math.hypot(mark.x - px, mark.y - py) < mark.radius + 0.4 &&
            mark.landTick - state.tick <= 9 &&
            mark.landTick - state.tick >= 1,
        );
        if (covered && state.tick - lastDodge >= 24) {
          sim.enqueue({ type: 'dodge' });
          lastDodge = state.tick;
        }
        sim.tick();
        const hp = sim.getState().vitals.hp;
        if (hp < lastHp) {
          hits += 1;
          if (warden.boss?.phase === 1) hitsInPhaseOne += 1;
        }
        lastHp = hp;
      }
      expect(hits, `hold ${hold}`).toBeGreaterThan(0);
      expect(hitsInPhaseOne, `hold ${hold} phase one`).toBeGreaterThan(0);
    }
  });
});
