import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { classRulesFromContent } from './classes/rules.ts';
import { combatOptionsFromContent } from './combat/setup.ts';
import { loadShippedContent } from './content/shipped.ts';
import { lootRulesFromContent } from './loot/roll.ts';
import { mountRulesFromContent } from './mounts.ts';
import { progressionRulesFromContent } from './progression.ts';
import { questRulesFromContent } from './quests/setup.ts';
import { Simulation, type Command } from './simulation.ts';
import { parseTiledMap } from './world/tiled.ts';
import { questSummaryText, rewardText, type QuestView } from '../ui/questStore.ts';

const content = loadShippedContent();
if (!content.hiddenDungeon) throw new Error('hidden dungeon content missing');
const hidden = content.hiddenDungeon;
const external = {
  'journey-iso.tsj': JSON.parse(readFileSync('content/maps/journey-iso.tsj', 'utf8')) as Record<
    string,
    unknown
  >,
};
const maps = ['town', 'overworld', 'dungeon', 'wilds', 'hidden-dungeon'].map((name) =>
  parseTiledMap(JSON.parse(readFileSync('content/maps/' + name + '.tmj', 'utf8')), external),
);

function world(): Simulation {
  const sim = new Simulation({
    seed: 10,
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
    classes: classRulesFromContent(content),
    mounts: mountRulesFromContent(content),
    hiddenDungeon: hidden,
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

function travel(sim: Simulation, x: number, y: number, destination: string): void {
  for (let i = 0; i < 80; i += 1) {
    sim.enqueue({ type: 'move', x, y });
    sim.tick();
    if (sim.getState().zoneId === destination) return;
  }
  throw new Error('did not reach ' + destination);
}

const WARNING = 'much stronger than in the regular dungeon';
const OPENED = 'The stone opens.';

function warnings(sim: Simulation): number {
  return sim.getState().notices?.filter((n) => n.text.includes(WARNING)).length ?? 0;
}

describe('M10 fix: low-level warning before and on entering Whispering Hollow', () => {
  it('warns a level 5 character at the entrance and once on entry, without blocking entry', () => {
    const sim = world();
    command(sim, { type: 'set-level', level: 5 });
    command(sim, { type: 'teleport', zoneId: 'wilds', x: 34.5, y: 7 });
    run(sim, 20);
    expect(sim.hiddenEntranceView()?.lowLevel).toBe(true);
    command(sim, { type: 'open-hidden-dungeon' });
    expect(sim.getState().hiddenDungeonOpen).toBe(true);
    travel(sim, 0, -1, 'hidden-dungeon');
    expect(sim.getState().zoneId).toBe('hidden-dungeon');
    expect(warnings(sim)).toBe(1);
    // Standing inside does not repeat the warning.
    run(sim, 30);
    expect(warnings(sim)).toBe(1);
  });

  it('does not warn a level 8 character', () => {
    const sim = world();
    command(sim, { type: 'set-level', level: 8 });
    command(sim, { type: 'teleport', zoneId: 'wilds', x: 34.5, y: 7 });
    run(sim, 20);
    expect(sim.hiddenEntranceView()?.lowLevel).toBe(false);
    command(sim, { type: 'teleport', zoneId: 'hidden-dungeon', spawnId: 'default' });
    expect(sim.getState().zoneId).toBe('hidden-dungeon');
    expect(warnings(sim)).toBe(0);
  });

  it('warns again on a later entry, once per entry', () => {
    const sim = world();
    command(sim, { type: 'set-level', level: 3 });
    command(sim, { type: 'teleport', zoneId: 'hidden-dungeon', spawnId: 'default' });
    run(sim, 2);
    expect(warnings(sim)).toBe(1);
    travel(sim, 0, 1, 'wilds');
    run(sim, 90);
    expect(warnings(sim)).toBe(0);
    command(sim, { type: 'teleport', zoneId: 'wilds', x: 34.5, y: 7 });
    run(sim, 20);
    travel(sim, 0, -1, 'hidden-dungeon');
    expect(warnings(sim)).toBe(1);
  });
});

describe('M10 fix: the stone-opens notice expires after 80 ticks across zone changes', () => {
  it('clears the notice after entering the Hollow and returning to the Wilds', () => {
    const sim = world();
    command(sim, { type: 'teleport', zoneId: 'wilds', x: 34.5, y: 7 });
    run(sim, 20);
    command(sim, { type: 'open-hidden-dungeon' });
    const opened = sim.getState().tick;
    expect(sim.getState().notices?.some((n) => n.text.includes(OPENED))).toBe(true);
    travel(sim, 0, -1, 'hidden-dungeon');
    expect(sim.getState().zoneId).toBe('hidden-dungeon');
    travel(sim, 0, 1, 'wilds');
    expect(sim.getState().zoneId).toBe('wilds');
    while (sim.getState().tick < opened + 79) run(sim, 1);
    expect(sim.getState().notices?.some((n) => n.text.includes(OPENED))).toBe(true);
    run(sim, 4);
    expect(sim.getState().notices?.some((n) => n.text.includes(OPENED))).toBe(false);
  });
});

describe('M10 fix: mount quest text when a better mount is owned', () => {
  const quest = (status: QuestView['status']): QuestView => ({
    id: 'mount-common-quest',
    kind: 'kill',
    category: 'mount',
    oneTime: true,
    requiresClassless: false,
    minLevel: 5,
    target: 'boar',
    title: 'A Steed for the Road',
    summary:
      'Elder Maren keeps a steady horse for a traveller who has proven themselves. Reach level 5, drive off 5 boars, and the Common mount is yours. Press M to summon or dismiss it.',
    status,
    progress: 0,
    count: 5,
    rewards: {
      xp: 100,
      gold: 40,
      item: null,
      classChange: null,
      classChoice: false,
      mount: 'common',
    },
  });

  it('keeps the original text with no mount or only the Common mount', () => {
    for (const owned of [null, 'common']) {
      expect(questSummaryText(quest('available'), owned)).toContain('the Common mount is yours');
      expect(rewardText(quest('available'), owned)).toBe('100 XP · 40 gold · Common mount');
    }
  });

  it('says a better owned mount will not be replaced, in the offer, reward and turn-in text', () => {
    for (const owned of ['rare', 'epic', 'legendary']) {
      for (const status of ['available', 'active', 'ready'] as const) {
        const text = questSummaryText(quest(status), owned);
        expect(text).toContain('already have a better mount');
        expect(text).toContain('will not replace it');
        expect(text).not.toContain('Common mount is yours');
      }
      expect(questSummaryText(quest('done'), owned)).toContain('did not replace it');
      expect(rewardText(quest('ready'), owned)).toBe(
        '100 XP · 40 gold · Common mount (not granted: you already have a better mount)',
      );
    }
  });
});
