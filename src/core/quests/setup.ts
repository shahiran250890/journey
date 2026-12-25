import type { ContentBundle } from '../content/load.ts';
import type { ZoneMap } from '../world/types.ts';
import type { QuestDef, QuestRules } from './types.ts';

/** Quest giver from the town marker, herbs from `herb` markers, quests from content. */
export function questRulesFromContent(
  content: ContentBundle,
  maps: readonly ZoneMap[],
): QuestRules {
  let giver: QuestRules['giver'] | null = null;
  const spots: { id: string; zoneId: string; x: number; y: number }[] = [];
  for (const map of maps) {
    for (const marker of map.markers) {
      if (marker.kind === 'quest-npc' && marker.id === content.quests.npc) {
        giver = {
          id: marker.id,
          name: content.quests.giver.name,
          zoneId: map.id,
          x: marker.x,
          y: marker.y,
          talkRadius: content.quests.giver.talkRadius,
        };
      }
      if (marker.kind === 'herb') {
        spots.push({ id: marker.id, zoneId: map.id, x: marker.x, y: marker.y });
      }
    }
  }
  if (!giver) throw new Error(`no ${content.quests.npc} marker on any map`);
  const quests: QuestDef[] = [];
  for (const quest of content.quests.quests) {
    if (quest.kind === 'kill' || quest.kind === 'collect' || quest.kind === 'dungeon') {
      quests.push({
        id: quest.id,
        category: 'standard',
        oneTime: false,
        requiresClassless: false,
        kind: quest.kind,
        target: quest.target,
        count: quest.count,
        title: quest.title,
        summary: quest.summary,
        rewards: {
          xp: quest.rewards.xp,
          gold: quest.rewards.gold,
          item: { slot: quest.rewards.item.slot, rarity: quest.rewards.item.rarity },
          classChange: null,
          classChoice: false,
        },
      });
      continue;
    }
    if (quest.kind === 'mount') {
      // M9: the Elder Maren mount quest. One-time; offered from its minimum level.
      quests.push({
        id: quest.id,
        category: 'mount',
        oneTime: true,
        requiresClassless: false,
        minLevel: quest.minLevel,
        kind: quest.objective.kind,
        target: quest.objective.target,
        count: quest.objective.count,
        title: quest.title,
        summary: quest.summary,
        rewards: {
          xp: quest.rewards.xp,
          gold: quest.rewards.gold,
          item: null,
          classChange: null,
          classChoice: false,
          mount: quest.rewards.mount,
        },
      });
      continue;
    }
    if (!quest.enabled) continue;
    const town = quest.kind === 'town';
    quests.push({
      id: quest.id,
      category: town ? 'town' : 'class',
      oneTime: town,
      requiresClassless: !town,
      kind: quest.objective.kind,
      target: quest.objective.target,
      count: quest.objective.count,
      title: quest.title,
      summary: quest.summary,
      rewards: {
        xp: quest.rewards.xp,
        gold: quest.rewards.gold,
        item: null,
        classChange: 'itemRarity' in quest.rewards ? quest.rewards.itemRarity : null,
        classChoice: !town,
      },
    });
  }
  const collect = quests.find((quest) => quest.kind === 'collect' && quest.target === 'herb');
  if (collect && spots.length < collect.count) {
    throw new Error(`only ${spots.length} herb spots for a ${collect.count}-herb quest`);
  }
  return {
    giver,
    quests,
    herbs: {
      name: content.quests.herbs.name,
      gatherRadius: content.quests.herbs.gatherRadius,
      respawnTicks: content.quests.herbs.respawnTicks,
      spots,
    },
  };
}
