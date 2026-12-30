import type { ContentBundle } from '../content/load.ts';
import type { CharacterSave } from './character.ts';

/** The content ids a save can point at. */
export interface ImportRefs {
  zoneIds: ReadonlySet<string>;
  itemBaseIds: ReadonlySet<string>;
  questIds: ReadonlySet<string>;
  classIds: ReadonlySet<string>;
  skillIds: ReadonlySet<string>;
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
    skillIds: new Set(
      content.classes.classes.flatMap((entry) => entry.skills.map((skill) => skill.id)),
    ),
  };
}

/**
 * Why a parsed save cannot be used by this game, or null when it can. A save
 * that names a zone, item, quest, class, or skill this build does not have is
 * damaged: loading it would start a fresh character instead (an unknown zone),
 * or quietly drop or ignore part of the save.
 */
export function unusableSaveReason(save: CharacterSave, refs: ImportRefs): string | null {
  const damaged = 'The save in the file is damaged and cannot be used';
  if (save.placed && !refs.zoneIds.has(save.zoneId)) {
    return `${damaged}: it is in an unknown zone (${save.zoneId}).`;
  }
  if (
    typeof save.hiddenDungeonOpen !== 'boolean' ||
    (save.placed && save.zoneId === 'hidden-dungeon' && !save.hiddenDungeonOpen)
  ) {
    return `${damaged}: its hidden dungeon state is invalid.`;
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
    if (!refs.skillIds.has(id))
      return `${damaged}: it has a cooldown for an unknown skill (${id}).`;
  }
  return null;
}
