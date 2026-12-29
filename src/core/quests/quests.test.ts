import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { combatOptionsFromContent } from '../combat/setup.ts';
import { loadShippedContent } from '../content/shipped.ts';
import { lootRulesFromContent } from '../loot/roll.ts';
import { progressionRulesFromContent } from '../progression.ts';
import { BAG_FULL_TURN_IN, Simulation } from '../simulation.ts';
import { parseTiledMap } from '../world/tiled.ts';
import {
  abandonQuest,
  acceptQuest,
  completeQuestObjective,
  freshQuestLog,
  normalizeQuestLog,
  recordProgress,
  turnInQuest,
  wantsProgress,
} from './log.ts';
import { questRulesFromContent } from './setup.ts';
import type { QuestDef } from './types.ts';

const defs: QuestDef[] = [
  {
    id: 'wolves',
    category: 'standard',
    oneTime: false,
    requiresClassless: false,
    kind: 'kill',
    target: 'wolf',
    count: 3,
    title: 'Wolves',
    summary: '',
    rewards: {
      xp: 10,
      gold: 5,
      item: { slot: 'boots', rarity: 'rare' },
      classChange: null,
      classChoice: false,
    },
  },
  {
    id: 'herbs',
    category: 'standard',
    oneTime: false,
    requiresClassless: false,
    kind: 'collect',
    target: 'herb',
    count: 2,
    title: 'Herbs',
    summary: '',
    rewards: {
      xp: 8,
      gold: 3,
      item: { slot: 'accessory', rarity: 'rare' },
      classChange: null,
      classChoice: false,
    },
  },
];

function shippedWorld(seed = 7) {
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
  const quests = questRulesFromContent(content, maps);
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
    progression: progressionRulesFromContent(content.progression, content.combat.feedbackTicks),
    loot: lootRulesFromContent(content),
    quests,
  });
  return { sim, quests, content, maps };
}

function run(sim: Simulation, ticks = 1): void {
  for (let index = 0; index < ticks; index += 1) sim.tick();
}

function status(sim: Simulation, id: string): string | undefined {
  return sim.getState().quests.find((quest) => quest.id === id)?.status;
}

describe('quest log transitions', () => {
  it('moves available → active → ready → done and refuses out-of-order steps', () => {
    let log = freshQuestLog(defs);
    expect(log.map((entry) => entry.status)).toEqual(['available', 'available']);
    expect(turnInQuest(log, defs, 'wolves')).toBeNull();
    expect(abandonQuest(log, 'wolves')).toBeNull();
    log = acceptQuest(log, 'wolves') ?? log;
    expect(log[0]).toEqual({ id: 'wolves', status: 'active', progress: 0 });
    expect(acceptQuest(log, 'wolves')).toBeNull();
    expect(wantsProgress(log, defs, 'kill', 'wolf')).toBe(true);
    expect(wantsProgress(log, defs, 'kill', 'boar')).toBe(false);
    expect(wantsProgress(log, defs, 'collect', 'herb')).toBe(false);

    let step = recordProgress(log, defs, 'kill', 'boar');
    expect(step.advanced).toEqual([]);
    for (let kill = 0; kill < 2; kill += 1) log = recordProgress(log, defs, 'kill', 'wolf').log;
    expect(log[0]).toEqual({ id: 'wolves', status: 'active', progress: 2 });
    step = recordProgress(log, defs, 'kill', 'wolf');
    expect(step.advanced).toEqual([{ id: 'wolves', status: 'ready', progress: 3 }]);
    log = step.log;
    // Extra kills past the count do nothing.
    expect(recordProgress(log, defs, 'kill', 'wolf').advanced).toEqual([]);

    const turned = turnInQuest(log, defs, 'wolves');
    expect(turned?.rewards).toEqual(defs[0]?.rewards);
    log = turned?.log ?? log;
    expect(log[0]?.status).toBe('done');
    expect(turnInQuest(log, defs, 'wolves')).toBeNull();
    expect(acceptQuest(log, 'wolves')).toBeNull();
    expect(completeQuestObjective(log, defs, 'wolves')).toBeNull();
  });

  it('only counts progress for accepted quests and loses it on abandon', () => {
    let log = freshQuestLog(defs);
    log = recordProgress(log, defs, 'collect', 'herb').log;
    expect(log[1]?.progress).toBe(0);
    log = acceptQuest(log, 'herbs') ?? log;
    log = recordProgress(log, defs, 'collect', 'herb').log;
    expect(log[1]).toEqual({ id: 'herbs', status: 'active', progress: 1 });
    log = abandonQuest(log, 'herbs') ?? log;
    expect(log[1]).toEqual({ id: 'herbs', status: 'available', progress: 0 });
    // A ready quest cannot be abandoned: only the turn-in is left.
    log = completeQuestObjective(log, defs, 'herbs') ?? log;
    expect(log[1]?.status).toBe('ready');
    expect(abandonQuest(log, 'herbs')).toBeNull();
  });

  it('never mutates the log it was given', () => {
    const log = freshQuestLog(defs);
    const copy = JSON.parse(JSON.stringify(log)) as unknown;
    acceptQuest(log, 'wolves');
    recordProgress(log, defs, 'kill', 'wolf');
    completeQuestObjective(log, defs, 'herbs');
    expect(log).toEqual(copy);
  });

  it('normalizes a saved log against the shipped quests', () => {
    const { log, changed } = normalizeQuestLog(defs, [
      { id: 'wolves', status: 'active', progress: 99 },
      { id: 'retired', status: 'done', progress: 1 },
    ]);
    expect(changed).toBe(true);
    expect(log).toEqual([
      { id: 'wolves', status: 'ready', progress: 3 },
      { id: 'herbs', status: 'available', progress: 0 },
    ]);
    const clean = normalizeQuestLog(defs, log);
    expect(clean.changed).toBe(false);
    expect(clean.log).toEqual(log);
  });
});

describe('quests in the simulation', () => {
  it('builds the giver from the town marker, with the class quests after the standard ones', () => {
    const { quests } = shippedWorld();
    expect(quests.giver.name).toBe('Elder Maren');
    expect(quests.giver.zoneId).toBe('town');
    expect(quests.quests.map((quest) => [quest.category, quest.kind])).toEqual([
      ['standard', 'kill'],
      ['standard', 'collect'],
      ['standard', 'dungeon'],
      ['class', 'dungeon'],
      ['town', 'kill'],
      ['mount', 'kill'],
    ]);
    expect(quests.herbs.spots).toHaveLength(8);
  });

  it('only accepts and turns in quests near the giver, then pays XP, gold, and an item', () => {
    const { sim, quests } = shippedWorld();
    const wolves = quests.quests.find((quest) => quest.kind === 'kill');
    if (!wolves) throw new Error('missing kill quest');
    sim.enqueue({ type: 'teleport', zoneId: 'overworld', spawnId: 'default' });
    run(sim);
    expect(sim.getState().nearQuestGiver).toBe(false);
    sim.enqueue({ type: 'accept-quest', questId: wolves.id });
    run(sim);
    expect(status(sim, wolves.id)).toBe('available');

    sim.enqueue({ type: 'teleport', zoneId: 'town', spawnId: 'default' });
    run(sim);
    expect(sim.getState().nearQuestGiver).toBe(true);
    sim.enqueue({ type: 'accept-quest', questId: wolves.id });
    run(sim);
    expect(status(sim, wolves.id)).toBe('active');

    sim.enqueue({ type: 'turn-in-quest', questId: wolves.id });
    run(sim);
    expect(status(sim, wolves.id)).toBe('active');

    // Real wolf kills count toward the quest.
    sim.enqueue({ type: 'teleport', zoneId: 'overworld', spawnId: 'default' });
    run(sim);
    sim.enqueue({ type: 'kill-all' });
    run(sim, 2);
    // kill-all clears the current zone only; M8 added wolves in the Wilds.
    const wolvesInWorld = sim
      .getState()
      .monsters.filter((monster) => monster.kind === 'wolf' && monster.zoneId === 'overworld');
    const progress = sim.getState().quests.find((quest) => quest.id === wolves.id)?.progress;
    expect(progress).toBe(Math.min(wolves.count, wolvesInWorld.length));
    expect(sim.getState().notices.some((notice) => notice.text.includes(wolves.title))).toBe(true);

    sim.enqueue({ type: 'complete-quest', questId: wolves.id });
    run(sim);
    expect(status(sim, wolves.id)).toBe('ready');
    sim.enqueue({ type: 'teleport', zoneId: 'town', spawnId: 'default' });
    run(sim);
    const before = sim.getState();
    const xpBefore = before.vitals.xp;
    const itemsBefore = before.items.length;
    sim.enqueue({ type: 'turn-in-quest', questId: wolves.id });
    run(sim);
    const after = sim.getState();
    expect(status(sim, wolves.id)).toBe('done');
    expect(after.vitals.xp).toBe(xpBefore + wolves.rewards.xp);
    expect(after.gold).toBe(before.gold + wolves.rewards.gold);
    expect(after.items).toHaveLength(itemsBefore + 1);
    const reward = after.items[after.items.length - 1];
    expect(reward?.slot).toBe(wolves.rewards.item?.slot);
    expect(reward?.rarity).toBe(wolves.rewards.item?.rarity);

    // A done quest cannot be taken again until a debug reset.
    sim.enqueue({ type: 'accept-quest', questId: wolves.id });
    run(sim);
    expect(status(sim, wolves.id)).toBe('done');
    sim.enqueue({ type: 'reset-quests' });
    run(sim);
    expect(status(sim, wolves.id)).toBe('available');
  });

  it('gathers herbs only while the herb quest is active, and herbs regrow', () => {
    const { sim, quests } = shippedWorld();
    const herbs = quests.quests.find((quest) => quest.kind === 'collect');
    const spot = quests.herbs.spots[0];
    if (!herbs || !spot) throw new Error('missing herb quest');
    sim.enqueue({ type: 'teleport', zoneId: 'overworld', x: spot.x, y: spot.y });
    run(sim, 2);
    expect(sim.getState().herbs.every((herb) => herb.readyAt === 0)).toBe(true);

    sim.enqueue({ type: 'teleport', zoneId: 'town', spawnId: 'default' });
    run(sim);
    sim.enqueue({ type: 'accept-quest', questId: herbs.id });
    run(sim);
    sim.enqueue({ type: 'teleport', zoneId: 'overworld', x: spot.x, y: spot.y });
    run(sim, 2);
    const state = sim.getState();
    expect(state.quests.find((quest) => quest.id === herbs.id)?.progress).toBe(1);
    const node = state.herbs.find((herb) => herb.id === spot.id);
    expect(node?.readyAt).toBeGreaterThan(state.tick);
    run(sim, 3);
    expect(sim.getState().quests.find((quest) => quest.id === herbs.id)?.progress).toBe(1);
    run(sim, quests.herbs.respawnTicks);
    expect(sim.getState().quests.find((quest) => quest.id === herbs.id)?.progress).toBe(2);
  });

  it('saves quest state, gold, and boss progress and restores them', () => {
    const { sim, quests } = shippedWorld();
    const first = quests.quests[0];
    if (!first) throw new Error('missing quest');
    sim.enqueue({ type: 'accept-quest', questId: first.id });
    run(sim);
    sim.enqueue({ type: 'complete-quest', questId: first.id });
    run(sim);
    sim.enqueue({ type: 'turn-in-quest', questId: first.id });
    run(sim);
    sim.enqueue({ type: 'kill-boss' });
    run(sim, 2);
    const save = sim.toSave();
    expect(save.revision).toBe(10);
    expect(save.gold).toBe(first.rewards.gold);
    expect(save.quests.find((quest) => quest.id === first.id)?.status).toBe('done');
    expect(save.world).toMatchObject({ bossDefeated: true, bossKills: 1 });
    // The boss died two ticks ago: almost its whole timer is left.
    expect(save.world.bossRespawnTicks).toBeGreaterThan(1000);
    const next = shippedWorld().sim;
    next.restore(save);
    expect(next.getState().monsters.find((monster) => monster.boss)?.alive).toBe(false);
    expect(next.getState().gold).toBe(first.rewards.gold);
    expect(next.getState().quests).toEqual(sim.getState().quests);
    expect(next.getState().world).toEqual({ bossDefeated: true, bossKills: 1 });
  });

  it('blocks a turn-in while the bag is full instead of dropping the reward (QA p2)', () => {
    const { sim, quests } = shippedWorld();
    const wolves = quests.quests[0];
    if (!wolves) throw new Error('missing quest');
    // Exactly a bagful, so nothing waits on the ground to refill a freed slot.
    for (let index = 0; index < sim.getState().lootCapacity; index += 1) {
      sim.enqueue({ type: 'grant-loot' });
      run(sim);
    }
    const full = sim.getState();
    expect(full.items.length).toBe(full.lootCapacity);
    expect(full.ground).toHaveLength(0);
    expect(sim.bagHasRoom()).toBe(false);
    sim.enqueue({ type: 'accept-quest', questId: wolves.id });
    run(sim);
    sim.enqueue({ type: 'complete-quest', questId: wolves.id });
    run(sim);
    const groundBefore = sim.getState().ground.length;
    sim.enqueue({ type: 'turn-in-quest', questId: wolves.id });
    run(sim, 2);
    const blocked = sim.getState();
    expect(status(sim, wolves.id)).toBe('ready');
    expect(blocked.ground.length).toBe(groundBefore);
    expect(blocked.gold).toBe(0);
    expect(blocked.notices.some((notice) => notice.text === BAG_FULL_TURN_IN)).toBe(true);

    // Make room, then the turn-in pays out into the bag.
    const spare = blocked.items.find(
      (item) => !Object.values(blocked.equipment).includes(item.instanceId),
    );
    if (!spare) throw new Error('no bag item to drop');
    sim.enqueue({ type: 'drop-item', instanceId: spare.instanceId });
    run(sim);
    expect(sim.bagHasRoom()).toBe(true);
    const bagBefore = sim.getState().items.length;
    sim.enqueue({ type: 'turn-in-quest', questId: wolves.id });
    run(sim);
    expect(status(sim, wolves.id)).toBe('done');
    expect(sim.getState().items.length).toBe(bagBefore + 1);
    expect(sim.getState().gold).toBe(wolves.rewards.gold);
  });

  it('ignores an abandon on a ready quest', () => {
    const { sim, quests } = shippedWorld();
    const wolves = quests.quests[0];
    if (!wolves) throw new Error('missing quest');
    sim.enqueue({ type: 'complete-quest', questId: wolves.id });
    run(sim);
    sim.enqueue({ type: 'abandon-quest', questId: wolves.id });
    run(sim);
    expect(status(sim, wolves.id)).toBe('ready');
  });
});
