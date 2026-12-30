import hiddenDungeon from '../../content/maps/hidden-dungeon.tmj';
import dungeon from '../../content/maps/dungeon.tmj';
import overworld from '../../content/maps/overworld.tmj';
import tileset from '../../content/maps/journey-iso.tsj';
import town from '../../content/maps/town.tmj';
import wilds from '../../content/maps/wilds.tmj';
import { classRulesFromContent } from '../core/classes/rules.ts';
import { combatOptionsFromContent } from '../core/combat/setup.ts';
import type { ContentBundle } from '../core/content/load.ts';
import { lootRulesFromContent } from '../core/loot/roll.ts';
import { progressionRulesFromContent } from '../core/progression.ts';
import { mountRulesFromContent } from '../core/mounts.ts';
import { questRulesFromContent } from '../core/quests/setup.ts';
import { Simulation } from '../core/simulation.ts';
import { parseTiledMap } from '../core/world/tiled.ts';

export function createJourneySimulation(content: ContentBundle, seed: number): Simulation {
  const external = { 'journey-iso.tsj': tileset as Record<string, unknown> };
  const maps = [town, overworld, dungeon, wilds, hiddenDungeon].map((map) =>
    parseTiledMap(map, external),
  );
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
    classes: classRulesFromContent(content),
    mounts: mountRulesFromContent(content),
    ...(content.hiddenDungeon ? { hiddenDungeon: content.hiddenDungeon } : {}),
  });
}
