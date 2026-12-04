import type { ContentBundle } from '../content/load.ts';
import type { StatId } from '../progression.ts';
import { STAT_IDS } from '../progression.ts';
import type { ZoneMap } from '../world/types.ts';
import type { CombatOptions, MonsterDef } from './types.ts';

export function combatOptionsFromContent(
  content: ContentBundle,
  maps: readonly ZoneMap[],
): CombatOptions {
  const stats = emptyStats();
  for (const stat of content.stats) stats[stat.id] = stat.startingValue;
  const known = new Set<string>(content.monsters.types.map((monster) => monster.id));
  const camps = [];
  for (const map of maps) {
    for (const marker of map.markers) {
      if (marker.kind !== 'monster-spawn') continue;
      const monsterId = marker.properties.monster;
      if (typeof monsterId !== 'string' || !known.has(monsterId)) {
        throw new Error(`camp ${marker.id} has no known monster`);
      }
      if (!marker.shape) throw new Error(`camp ${marker.id} has no area`);
      camps.push({ id: marker.id, zoneId: map.id, monsterId, shape: marker.shape });
    }
  }
  for (const monster of content.monsters.types) {
    if (!camps.some((camp) => camp.monsterId === monster.id)) {
      throw new Error(`monster ${monster.id} has no camp`);
    }
  }
  return {
    stats,
    rules: {
      minDamage: content.combat.minDamage,
      hurtFlashTicks: content.combat.hurtFlashTicks,
      feedbackTicks: content.combat.feedbackTicks,
      homeArrive: content.combat.homeArrive,
      critChancePerLuk: content.combat.critChancePerLuk,
      critMultiplier: content.combat.critMultiplier,
      maxHpBase: content.combat.player.maxHpBase,
      maxHpPerVit: content.combat.player.maxHpPerVit,
      defencePerVit: content.combat.player.defencePerVit,
      healOnKill: content.combat.player.healOnKill,
      gearHealCap: {
        periodTicks: content.combat.player.gearHealCap.periodTicks,
        maxHpFraction: content.combat.player.gearHealCap.maxHpFraction,
      },
      attacks: content.combat.attacks,
    },
    monsters: content.monsters.types.map((monster) => ({
      ...monster,
      attackWindupTicks: content.monsters.attackWindupTicks,
    })),
    camps,
    spawnSalt: content.monsters.spawnSalt,
    spawnGridStep: content.monsters.spawnGridStep,
  };
}

function emptyStats(): Record<StatId, number> {
  const stats = {} as Record<StatId, number>;
  for (const id of STAT_IDS) stats[id] = 0;
  return stats;
}

export function monsterById(monsters: readonly MonsterDef[], id: string): MonsterDef {
  const found = monsters.find((monster) => monster.id === id);
  if (!found) throw new Error(`unknown monster ${id}`);
  return found;
}
