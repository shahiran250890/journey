import type { ContentBundle } from '../content/load.ts';
import type { CharacterSave } from './character.ts';
import { createJourneySimulation } from '../../game/world.ts';

/** The content ids a save can point at. */
export interface ImportRefs {
  zoneIds: ReadonlySet<string>;
  itemBaseIds: ReadonlySet<string>;
  questIds: ReadonlySet<string>;
  classIds: ReadonlySet<string>;
}

export function importRefsFromContent(content: ContentBundle): ImportRefs {
  return {
    zoneIds: new Set(content.world.zones.map((zone) => zone.id)),
    itemBaseIds: new Set([
      ...content.loot.bases.map((base) => base.id),
      ...content.artifacts.catalog.items.map((item) => item.id),
      content.loot.classChange.id,
    ]),
    questIds: new Set(content.quests.quests.map((quest) => quest.id)),
    classIds: new Set(content.classes.classes.map((entry) => entry.id)),
  };
}

/**
 * Why a parsed save cannot be used by this game, or null when it can. A save
 * that names a zone, item, quest, or class this build does not have, or that
 * the simulation refuses to restore for any other reason, is damaged: loading
 * it would start a fresh character instead.
 */
export function unusableSaveReason(
  save: CharacterSave,
  refs: ImportRefs,
  content: ContentBundle,
): string | null {
  const damaged = 'The save in the file is damaged and cannot be used';
  if (save.placed && !refs.zoneIds.has(save.zoneId)) {
    return `${damaged}: it is in an unknown zone (${save.zoneId}).`;
  }
  for (const drop of save.ground) {
    if (!refs.zoneIds.has(drop.zoneId)) {
      return `${damaged}: a dropped item is in an unknown zone (${drop.zoneId}).`;
    }
  }
  for (const item of [...save.items, ...save.ground.map((drop) => drop.item)]) {
    if (!refs.itemBaseIds.has(item.baseId)) {
      return `${damaged}: it holds an unknown item (${item.baseId}).`;
    }
  }
  for (const quest of save.quests) {
    if (!refs.questIds.has(quest.id)) {
      return `${damaged}: it refers to an unknown quest (${quest.id}).`;
    }
  }
  if (save.class && !refs.classIds.has(save.class.id)) {
    return `${damaged}: it has an unknown class (${save.class.id}).`;
  }
  for (const id of Object.keys(save.skillCooldowns)) {
    const known = content.classes.classes.some((entry) =>
      entry.skills.some((skill) => skill.id === id),
    );
    if (!known) return `${damaged}: it has a cooldown for an unknown skill (${id}).`;
  }
  // Anything else the game would refuse when it loads the slot.
  try {
    createJourneySimulation(content, 1).restore(save);
  } catch (error) {
    const detail = error instanceof Error ? error.message : 'unknown error';
    return `${damaged}: the game cannot load it (${detail}).`;
  }
  return null;
}
