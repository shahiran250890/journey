import type { ContentBundle } from '../content/load.ts';
import type { StatId } from '../progression.ts';
import { STAT_IDS } from '../progression.ts';
import type { ZoneMap } from '../world/types.ts';
import { zoneScalingFromContent } from '../hiddenDungeon.ts';
import type { BossDef, CombatOptions, MonsterDef } from './types.ts';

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
    ...(content.hiddenDungeon ? { zoneScaling: zoneScalingFromContent(content) } : {}),
    spawnSalt: content.monsters.spawnSalt,
    spawnGridStep: content.monsters.spawnGridStep,
    bossStatusMultiplier: content.classes.tuning.bossStatusMultiplier,
    mana: {
      base: content.combat.player.mana.base,
      perInt: content.combat.player.mana.perInt,
      regenPerTick: content.combat.player.mana.regenPerSecond / content.progression.tickHz,
      regenPerIntPerTick:
        content.combat.player.mana.regenPerIntPerSecond / content.progression.tickHz,
    },
    ...bossFromContent(content, maps),
  };
}

/** The boss stands on the `boss-spawn` marker that names it. No marker, no boss. */
export function bossFromContent(
  content: ContentBundle,
  maps: readonly ZoneMap[],
): { boss?: BossDef } {
  const boss = content.boss;
  for (const map of maps) {
    if (map.id !== boss.zone) continue;
    const marker = map.markers.find(
      (candidate) => candidate.kind === 'boss-spawn' && candidate.properties.boss === boss.id,
    );
    if (!marker) continue;
    return {
      boss: {
        id: boss.id,
        name: boss.name,
        zoneId: map.id,
        home: { x: marker.x, y: marker.y },
        hp: boss.hp,
        defence: boss.defence,
        xp: boss.xp,
        bodyRadius: boss.bodyRadius,
        moveSpeedPerTick: boss.moveSpeedPerTick,
        aggroRadius: boss.aggroRadius,
        leashRadius: boss.leashRadius,
        respawnTicks: boss.respawnTicks,
        openingDelayTicks: boss.openingDelayTicks,
        levelScaling: {
          hpPerLevel: boss.levelScaling.hpPerLevel,
          damagePerLevel: boss.levelScaling.damagePerLevel,
        },
        phaseTwo: { ...boss.phaseTwo },
        patterns: { one: [...boss.patterns.one], two: [...boss.patterns.two] },
        attacks: {
          cleave: { ...boss.attacks.cleave },
          slam: {
            ...boss.attacks.slam,
            aftershock: boss.attacks.slam.aftershock
              ? {
                  damage: boss.attacks.slam.aftershock.damage,
                  delayTicks: boss.attacks.slam.aftershock.delayTicks,
                  radius: boss.attacks.slam.aftershock.radius,
                }
              : undefined,
          },
          spikes: { ...boss.attacks.spikes, reach: 0 },
        },
        charge: { ...boss.charge, shockwave: { ...boss.charge.shockwave } },
        volley: { ...boss.volley },
      },
    };
  }
  return {};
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
