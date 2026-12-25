import { readFileSync } from 'node:fs';
import { combatOptionsFromContent } from '../combat/setup.ts';
import { loadShippedContent } from '../content/shipped.ts';
import { lootRulesFromContent } from '../loot/roll.ts';
import { progressionRulesFromContent } from '../progression.ts';
import { questRulesFromContent } from '../quests/setup.ts';
import { Simulation } from '../simulation.ts';
import { parseTiledMap } from '../world/tiled.ts';
import { classRulesFromContent } from './rules.ts';

/** The shipped game, built the way src/game/world.ts builds it, for unit tests. */
export function shippedClassWorld(seed = 7) {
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
  const classes = classRulesFromContent(content);
  const combat = combatOptionsFromContent(content, maps);
  const progression = progressionRulesFromContent(
    content.progression,
    content.combat.feedbackTicks,
  );
  const loot = lootRulesFromContent(content);
  const sim = new Simulation({
    seed,
    moveSpeedPerTick: content.world.moveSpeedPerTick,
    spawn: { x: 0, y: 0 },
    zones: maps,
    startingZone: 'town',
    startingSpawn: 'default',
    bodyRadius: content.world.playerRadius,
    transitionLockTicks: content.world.transitionLockTicks,
    combat,
    progression,
    loot,
    quests,
    classes,
  });
  return { sim, content, maps, quests, classes, combat, progression, loot };
}

export function run(sim: Simulation, ticks = 1): void {
  for (let index = 0; index < ticks; index += 1) sim.tick();
}
