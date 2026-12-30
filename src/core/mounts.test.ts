import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { classRulesFromContent } from './classes/rules.ts';
import { combatOptionsFromContent } from './combat/setup.ts';
import { loadShippedContent } from './content/shipped.ts';
import { lootRulesFromContent } from './loot/roll.ts';
import {
  bossMountScaling,
  mountBonusStats,
  mountRulesFromContent,
  mountSpeedMultiplier,
} from './mounts.ts';
import { progressionRulesFromContent } from './progression.ts';
import { questRulesFromContent } from './quests/setup.ts';
import type { MountGrade } from './quests/types.ts';
import {
  CHARACTER_SAVE_VERSION,
  characterMigrations,
  freshCharacterSave,
  parseCharacterSave,
} from './save/character.ts';
import { importRefsFromContent, unusableSaveReason } from './save/importRefs.ts';
import { applyMigrations } from './save/migrate.ts';
import { exportSaveFile, readSaveFile } from './save/slots.ts';
import { Simulation } from './simulation.ts';
import { parseTiledMap } from './world/tiled.ts';

const content = loadShippedContent();
const external = {
  'journey-iso.tsj': JSON.parse(readFileSync('content/maps/journey-iso.tsj', 'utf8')) as Record<
    string,
    unknown
  >,
};
const maps = ['town', 'overworld', 'dungeon', 'wilds'].map((name) =>
  parseTiledMap(JSON.parse(readFileSync('content/maps/' + name + '.tmj', 'utf8')), external),
);
const rules = progressionRulesFromContent(content.progression, content.combat.feedbackTicks);
const MOUNT_QUEST = 'mount-common-quest';

function world(seed = 5): Simulation {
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
    progression: rules,
    loot: lootRulesFromContent(content),
    quests: questRulesFromContent(content, maps),
    classes: classRulesFromContent(content),
    mounts: mountRulesFromContent(content),
  });
}

function run(sim: Simulation, ticks = 1): void {
  for (let index = 0; index < ticks; index += 1) sim.tick();
}

function status(sim: Simulation, id: string): string | undefined {
  return sim.getState().quests.find((quest) => quest.id === id)?.status;
}

function toGiver(sim: Simulation): void {
  sim.enqueue({ type: 'teleport', zoneId: 'town', spawnId: 'default' });
  run(sim, 2);
  expect(sim.getState().nearQuestGiver).toBe(true);
}

/** Distance walked in 10 ticks in one direction from an open spot in town. */
function walkDistance(sim: Simulation): number {
  sim.enqueue({ type: 'teleport', zoneId: 'town', x: 12, y: 12 });
  run(sim, 20);
  const start = sim.getState().player;
  for (let i = 0; i < 10; i += 1) {
    sim.enqueue({ type: 'move', x: 1, y: 0 });
    sim.tick();
  }
  const end = sim.getState().player;
  return Math.hypot(end.x - start.x, end.y - start.y);
}

function giveWindCharm(sim: Simulation): void {
  const before = new Set(sim.getState().items.map((item) => item.instanceId));
  sim.enqueue({ type: 'spawn-item', slot: 'artifact', rarity: 'common', baseId: 'wind-charm' });
  run(sim);
  const item = sim.getState().items.find((candidate) => !before.has(candidate.instanceId));
  if (!item) throw new Error('wind charm not spawned');
  sim.enqueue({ type: 'equip', instanceId: item.instanceId });
  run(sim);
  expect(sim.getState().gear.moveSpeedMultiplier).toBeCloseTo(1.12, 5);
}

describe('M9 mount content', () => {
  it('defines the four grades with the proposed speeds, stats and boss scaling', () => {
    const mounts = mountRulesFromContent(content);
    expect(mounts.grades.map((grade) => [grade.id, grade.speedBonus])).toEqual([
      ['common', 0.3],
      ['rare', 0.45],
      ['epic', 0.6],
      ['legendary', 0.75],
    ]);
    expect(mounts.grades.map((grade) => grade.stats)).toEqual([
      { STR: 0, AGI: 0, INT: 0, VIT: 1, DEX: 0, LUK: 0 },
      { STR: 0, AGI: 1, INT: 0, VIT: 2, DEX: 0, LUK: 0 },
      { STR: 1, AGI: 2, INT: 0, VIT: 3, DEX: 0, LUK: 0 },
      { STR: 2, AGI: 3, INT: 0, VIT: 4, DEX: 0, LUK: 1 },
    ]);
    expect(mounts.grades.map((grade) => grade.bossScaling)).toEqual([
      { hp: 0.05, damage: 0.03 },
      { hp: 0.1, damage: 0.05 },
      { hp: 0.15, damage: 0.08 },
      { hp: 0.2, damage: 0.1 },
    ]);
    expect(mounts.speedCapMultiplier).toBe(2);
    expect(mounts.dungeon).toEqual({ autoDismountOnEnter: true, allowSummonInside: false });
    expect(mounts.dungeonZoneIds).toEqual(['dungeon', 'hidden-dungeon']);
  });

  it('raises regular monster HP and damage by 5 to 10 percent', () => {
    const expected = {
      wolf: { hp: 39, damage: 9.7, beforeHp: 36, beforeDamage: 9 },
      boar: { hp: 77, damage: 17.3, beforeHp: 72, beforeDamage: 16 },
      bandit: { hp: 56, damage: 14, beforeHp: 52, beforeDamage: 13 },
      slime: { hp: 24, damage: 6.5, beforeHp: 22, beforeDamage: 6 },
    } as const;
    for (const monster of content.monsters.types) {
      const want = expected[monster.id as keyof typeof expected];
      expect(monster.hp).toBe(want.hp);
      expect(monster.damage).toBe(want.damage);
      for (const ratio of [monster.hp / want.beforeHp, monster.damage / want.beforeDamage]) {
        expect(ratio).toBeGreaterThanOrEqual(1.05);
        expect(ratio).toBeLessThanOrEqual(1.1);
      }
    }
    const sim = world();
    const wolf = sim.getState().monsters.find((monster) => monster.kind === 'wolf');
    expect(wolf?.maxHp).toBe(39);
    expect(wolf?.damage).toBe(9.7);
  });
});

describe('M9 mount quest', () => {
  it('is offered by Elder Maren from level 5 and grants the Common mount on turn-in', () => {
    const sim = world();
    toGiver(sim);
    expect(status(sim, MOUNT_QUEST)).toBe('available');
    sim.enqueue({ type: 'accept-quest', questId: MOUNT_QUEST });
    run(sim);
    expect(status(sim, MOUNT_QUEST)).toBe('available');
    expect(sim.getState().notices.map((notice) => notice.text)).toContain(
      'A Steed for the Road needs level 5',
    );

    sim.enqueue({ type: 'set-level', level: 5 });
    run(sim);
    toGiver(sim);
    sim.enqueue({ type: 'accept-quest', questId: MOUNT_QUEST });
    run(sim);
    expect(status(sim, MOUNT_QUEST)).toBe('active');
    expect(sim.getState().mountGrade).toBeNull();

    sim.enqueue({ type: 'complete-quest', questId: MOUNT_QUEST });
    run(sim);
    expect(status(sim, MOUNT_QUEST)).toBe('ready');
    toGiver(sim);
    const xpBefore = sim.getState().vitals.xp;
    sim.enqueue({ type: 'turn-in-quest', questId: MOUNT_QUEST });
    run(sim);
    expect(status(sim, MOUNT_QUEST)).toBe('done');
    expect(sim.getState().mountGrade).toBe('common');
    expect(sim.getState().mounted).toBe(false);
    expect(sim.getState().vitals.xp).toBe(xpBefore + 100);
    expect(sim.getState().gold).toBe(40);
    // The mount is not a bag item.
    expect(sim.getState().items).toHaveLength(0);
  });

  it('counts real boar kills toward the objective', () => {
    const sim = world();
    sim.enqueue({ type: 'set-level', level: 5 });
    toGiver(sim);
    sim.enqueue({ type: 'accept-quest', questId: MOUNT_QUEST });
    run(sim);
    sim.enqueue({ type: 'teleport', zoneId: 'overworld', spawnId: 'default' });
    run(sim, 2);
    for (let round = 0; round < 4; round += 1) {
      sim.enqueue({ type: 'kill-all' });
      run(sim, 2);
      sim.enqueue({ type: 'teleport', zoneId: 'wilds', spawnId: 'default' });
      run(sim, 2);
      sim.enqueue({ type: 'kill-all' });
      run(sim, 2);
      sim.enqueue({ type: 'teleport', zoneId: 'overworld', spawnId: 'default' });
      run(sim, 2);
      if (status(sim, MOUNT_QUEST) === 'ready') break;
      // Let the boars respawn.
      run(sim, 400);
    }
    expect(status(sim, MOUNT_QUEST)).toBe('ready');
  });
});

describe('M9 summon, dismiss, speed and stats', () => {
  it('does nothing without a mount, and M toggles riding once owned', () => {
    const sim = world();
    sim.enqueue({ type: 'toggle-mount' });
    run(sim);
    expect(sim.getState().mounted).toBe(false);
    sim.enqueue({ type: 'set-mount-grade', grade: 'common' });
    run(sim);
    sim.enqueue({ type: 'toggle-mount' });
    run(sim);
    expect(sim.getState().mounted).toBe(true);
    sim.enqueue({ type: 'toggle-mount' });
    run(sim);
    expect(sim.getState().mounted).toBe(false);
  });

  it('rides faster by the grade bonus, and only while riding', () => {
    const base = walkDistance(world());
    expect(base).toBeGreaterThan(0.5);
    const bonus: Record<MountGrade, number> = {
      common: 0.3,
      rare: 0.45,
      epic: 0.6,
      legendary: 0.75,
    };
    for (const grade of Object.keys(bonus) as MountGrade[]) {
      const sim = world();
      sim.enqueue({ type: 'set-mount-grade', grade });
      run(sim);
      // Owned but not riding: normal speed.
      expect(walkDistance(sim) / base).toBeCloseTo(1, 3);
      sim.enqueue({ type: 'toggle-mount' });
      run(sim);
      expect(walkDistance(sim) / base).toBeCloseTo(1 + bonus[grade], 3);
    }
  });

  it('stacks riding speed with the Wind Charm and caps total speed at x2', () => {
    const base = walkDistance(world());
    const mounts = mountRulesFromContent(content);
    const sim = world();
    giveWindCharm(sim);
    expect(walkDistance(sim) / base).toBeCloseTo(1.12, 3);
    sim.enqueue({ type: 'set-mount-grade', grade: 'common' });
    sim.enqueue({ type: 'toggle-mount' });
    run(sim);
    expect(walkDistance(sim) / base).toBeCloseTo(1.12 * 1.3, 3);
    sim.enqueue({ type: 'set-mount-grade', grade: 'legendary' });
    run(sim);
    expect(walkDistance(sim) / base).toBeCloseTo(1.12 * 1.75, 3);
    // The cap itself: a hypothetical stronger charm is held at x2.
    expect(mountSpeedMultiplier(mounts, 'legendary', true, 1.3)).toBe(2);
    expect(mountSpeedMultiplier(mounts, 'legendary', false, 1.3)).toBe(1.3);
  });

  it('keeps the stat bonus on whether riding or not, and only the best grade counts', () => {
    const sim = world();
    const maxHpBefore = sim.getState().vitals.maxHp;
    sim.enqueue({ type: 'set-mount-grade', grade: 'common' });
    run(sim);
    // Common: +1 VIT = +8 max HP, not riding.
    expect(sim.getState().mounted).toBe(false);
    expect(sim.getState().vitals.maxHp).toBe(maxHpBefore + 8);
    sim.enqueue({ type: 'toggle-mount' });
    run(sim);
    expect(sim.getState().vitals.maxHp).toBe(maxHpBefore + 8);
    sim.enqueue({ type: 'toggle-mount' });
    sim.enqueue({ type: 'set-mount-grade', grade: 'legendary' });
    run(sim);
    expect(sim.getState().vitals.maxHp).toBe(maxHpBefore + 32);
    const mounts = mountRulesFromContent(content);
    expect(mountBonusStats(mounts, 'epic')).toEqual({
      STR: 1,
      AGI: 2,
      INT: 0,
      VIT: 3,
      DEX: 0,
      LUK: 0,
    });
  });

  it('a higher grade replaces a lower one and a lower one never downgrades', async () => {
    const { betterMount } = await import('./mounts.ts');
    expect(betterMount('common', 'rare')).toBe('rare');
    expect(betterMount('epic', 'rare')).toBe('epic');
    expect(betterMount(null, 'common')).toBe('common');
    expect(betterMount('legendary', null)).toBe('legendary');
  });
});

describe('M9 dungeons', () => {
  it('dismounts on entering the dungeon and refuses to summon inside (proposed)', () => {
    const sim = world();
    sim.enqueue({ type: 'set-mount-grade', grade: 'common' });
    sim.enqueue({ type: 'toggle-mount' });
    run(sim);
    expect(sim.getState().mounted).toBe(true);
    sim.enqueue({ type: 'teleport', zoneId: 'dungeon', spawnId: 'default' });
    run(sim);
    expect(sim.getState().zoneId).toBe('dungeon');
    expect(sim.getState().mounted).toBe(false);
    expect(sim.getState().mountGrade).toBe('common');
    sim.enqueue({ type: 'toggle-mount' });
    run(sim);
    expect(sim.getState().mounted).toBe(false);
    expect(sim.getState().notices.map((notice) => notice.text)).toContain(
      'You cannot summon your mount inside a dungeon.',
    );
    // Stat bonus still applies inside the dungeon.
    // Back outside, the mount can be summoned again.
    sim.enqueue({ type: 'teleport', zoneId: 'overworld', spawnId: 'default' });
    run(sim);
    sim.enqueue({ type: 'toggle-mount' });
    run(sim);
    expect(sim.getState().mounted).toBe(true);
  });

  it('does not dismount on attacking or taking a hit', () => {
    const sim = world();
    sim.enqueue({ type: 'set-mount-grade', grade: 'common' });
    sim.enqueue({ type: 'toggle-mount' });
    run(sim);
    sim.enqueue({ type: 'teleport', zoneId: 'overworld', spawnId: 'default' });
    run(sim, 2);
    expect(sim.getState().mounted).toBe(true);
    for (let i = 0; i < 200; i += 1) {
      sim.enqueue({ type: 'attack', style: 'melee' });
      sim.tick();
    }
    expect(sim.getState().mounted).toBe(true);
  });
});

describe('M9 Cave Warden scaling by best owned mount grade', () => {
  function bossOf(sim: Simulation) {
    const boss = sim.getState().monsters.find((monster) => monster.boss);
    if (!boss) throw new Error('no boss');
    return boss;
  }

  it('leaves the boss unchanged with no mount and scales HP by grade', () => {
    const plain = world();
    plain.enqueue({ type: 'set-level', level: 6 });
    run(plain, 3);
    const baseHp = bossOf(plain).maxHp;
    const factor: [MountGrade | null, number][] = [
      [null, 1],
      ['common', 1.05],
      ['rare', 1.1],
      ['epic', 1.15],
      ['legendary', 1.2],
    ];
    for (const [grade, mult] of factor) {
      const sim = world();
      sim.enqueue({ type: 'set-level', level: 6 });
      if (grade) sim.enqueue({ type: 'set-mount-grade', grade });
      run(sim, 3);
      expect(bossOf(sim).maxHp).toBe(Math.round(baseHp * mult));
    }
    // Damage: compare the raw damage of the boss's landed hits (taken + defence).
    const rawHit = (grade: MountGrade | null): number => {
      const sim = world();
      sim.enqueue({ type: 'set-level', level: 6 });
      if (grade) sim.enqueue({ type: 'set-mount-grade', grade });
      run(sim, 3);
      const home = bossOf(sim);
      sim.enqueue({ type: 'teleport', zoneId: 'dungeon', spawnId: 'boss-room' });
      run(sim);
      sim.enqueue({ type: 'teleport', zoneId: 'dungeon', x: home.homeX, y: home.homeY + 2.5 });
      run(sim);
      let lastHp = sim.getState().vitals.hp;
      for (let tick = 0; tick < 3000; tick += 1) {
        sim.tick();
        const hp = sim.getState().vitals.hp;
        if (hp < lastHp) {
          const state = sim.getState();
          const vit =
            state.progress.stats.VIT +
            state.gear.stats.VIT +
            mountBonusStats(mountRulesFromContent(content), state.mountGrade).VIT;
          return lastHp - hp + vit * content.combat.player.defencePerVit;
        }
        lastHp = hp;
      }
      throw new Error('boss never hit');
    };
    const plainHit = rawHit(null);
    expect(plainHit).toBeGreaterThan(0);
    // Ratios are checked loosely because mitigation and rounding apply per hit.
    const damageFactor: [MountGrade, number][] = [
      ['common', 1.03],
      ['rare', 1.05],
      ['epic', 1.08],
      ['legendary', 1.1],
    ];
    for (const [grade, mult] of damageFactor) {
      expect(Math.abs(rawHit(grade) - plainHit * mult)).toBeLessThanOrEqual(1.5);
    }
    const mounts = mountRulesFromContent(content);
    expect(bossMountScaling(mounts, null)).toEqual({ hp: 1, damage: 1 });
    expect(bossMountScaling(mounts, 'legendary').damage).toBeCloseTo(1.1, 6);
  });
});

describe('M9 save version 10', () => {
  it('is version 10 and stores the best owned grade and riding state', () => {
    expect(CHARACTER_SAVE_VERSION).toBe(11);
    const sim = world();
    sim.enqueue({ type: 'set-mount-grade', grade: 'common' });
    sim.enqueue({ type: 'toggle-mount' });
    run(sim);
    const save = sim.toSave();
    expect(save.revision).toBe(11);
    expect(save.mountGrade).toBe('common');
    expect(save.mounted).toBe(true);
    const loaded = world();
    loaded.restore(parseCharacterSave(JSON.parse(JSON.stringify(save)), rules));
    expect(loaded.getState().mountGrade).toBe('common');
    expect(loaded.getState().mounted).toBe(true);
  });

  it('migrates a version 9 save to no mount', () => {
    const v9: Record<string, unknown> = { ...freshCharacterSave(), revision: 9, gold: 9 };
    delete v9.mountGrade;
    delete v9.mounted;
    delete v9.hiddenDungeonOpen;
    const migrated = applyMigrations({ version: 9, data: v9 }, characterMigrations, 10);
    expect(migrated.version).toBe(10);
    expect(migrated.data).toMatchObject({
      revision: 10,
      gold: 9,
      mountGrade: null,
      mounted: false,
    });
    const text = exportSaveFile({ version: 9, data: v9 }, new Date());
    const back = readSaveFile(text, rules);
    if (!back.ok) throw new Error(back.reason);
    expect(back.save.mountGrade).toBeNull();
    const sim = world();
    sim.restore(back.save);
    expect(sim.getState().mountGrade).toBeNull();
  });

  it('refuses invalid mount grades on import and load', () => {
    for (const bad of ['mythic', 'Common', '', 3, true]) {
      const data = { ...freshCharacterSave(), mountGrade: bad };
      expect(() => parseCharacterSave(data, rules)).toThrow();
      const result = readSaveFile(
        exportSaveFile({ version: CHARACTER_SAVE_VERSION, data }, new Date()),
        rules,
      );
      expect(result.ok).toBe(false);
    }
    const missing: Record<string, unknown> = { ...freshCharacterSave() };
    delete missing.mountGrade;
    expect(() => parseCharacterSave(missing, rules)).toThrow();
    expect(() =>
      parseCharacterSave({ ...freshCharacterSave(), mounted: true, mountGrade: null }, rules),
    ).toThrow();
    for (const grade of ['common', 'rare', 'epic', 'legendary', null]) {
      expect(
        parseCharacterSave({ ...freshCharacterSave(), mountGrade: grade }, rules).mountGrade,
      ).toBe(grade);
    }
    expect(unusableSaveReason(freshCharacterSave(), importRefsFromContent(content))).toBeNull();
  });

  it('a new character owns no mount', () => {
    const sim = world();
    sim.enqueue({ type: 'set-mount-grade', grade: 'common' });
    run(sim);
    sim.resetToNewCharacter();
    expect(sim.getState().mountGrade).toBeNull();
    expect(sim.getState().mounted).toBe(false);
  });
});
