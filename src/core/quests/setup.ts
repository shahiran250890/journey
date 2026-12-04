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
  const standard = content.quests.quests.filter(
    (quest): quest is Extract<typeof quest, { kind: 'kill' | 'collect' | 'dungeon' }> =>
      quest.kind === 'kill' || quest.kind === 'collect' || quest.kind === 'dungeon',
  );
  const quests: QuestDef[] = standard.map((quest) => ({
    id: quest.id,
    kind: quest.kind,
    target: quest.target,
    count: quest.count,
    title: quest.title,
    summary: quest.summary,
    rewards: {
      xp: quest.rewards.xp,
      gold: quest.rewards.gold,
      item: { slot: quest.rewards.item.slot, rarity: quest.rewards.item.rarity },
    },
  }));
  const collect = quests.find((quest) => quest.kind === 'collect');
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
