import { describe, expect, it } from 'vitest';
import { loadShippedContent } from '../content/shipped.ts';
import {
  derivedCombat,
  progressionRulesFromContent,
  type CombatStatRules,
} from '../progression.ts';
import { rollRarity } from '../rarity.ts';
import { SeededRng } from '../rng.ts';
import { freshCharacterSave, parseCharacterSave } from '../save/character.ts';
import { Simulation } from '../simulation.ts';
import type { ZoneMap } from '../world/types.ts';
import type { CombatOptions, CombatRules, MonsterDef } from '../combat/types.ts';
import {
  createArtifactItem,
  createGearItem,
  dropChanceFor,
  gearModsFrom,
  lootRulesFromContent,
  rarityTiersForLuk,
  rollDrop,
} from './roll.ts';
import { RARITY_IDS, emptyEquipment, type RarityId } from './types.ts';

const content = loadShippedContent();
const rules = lootRulesFromContent(content);
const progression = progressionRulesFromContent(content.progression, content.combat.feedbackTicks);
const tiers = content.rarity.tiers;

const STARTING = { STR: 10, AGI: 10, INT: 10, VIT: 10, DEX: 10, LUK: 10 };

describe('rarity distribution', () => {
  it('stays inside tolerance across a long seeded run', () => {
    const rolls = 100_000;
    const rng = new SeededRng(20261117);
    const counts = Object.fromEntries(RARITY_IDS.map((id) => [id, 0])) as Record<RarityId, number>;
    for (let index = 0; index < rolls; index += 1) {
      const rolled = rollRarity(rng, tiers);
      counts[rolled as RarityId] += 1;
    }
    const expected: Record<RarityId, number> = {
      common: 0.55,
      rare: 0.28,
      epic: 0.12,
      legendary: 0.04,
      mythical: 0.009,
      unique: 0.001,
    };
    let chiSquare = 0;
    for (const id of RARITY_IDS) {
      const mean = expected[id] * rolls;
      const sigma = Math.sqrt(mean * (1 - expected[id]));
      expect(Math.abs(counts[id] - mean)).toBeLessThan(sigma * 5);
      chiSquare += (counts[id] - mean) ** 2 / mean;
    }
    expect(chiSquare).toBeLessThan(30);
    expect(
      counts.common +
        counts.rare +
        counts.epic +
        counts.legendary +
        counts.mythical +
        counts.unique,
    ).toBe(rolls);
  });

  it('leaves the approved weights alone at the starting LUK', () => {
    expect(rarityTiersForLuk(tiers, 10, rules.lukRarityShiftPerPoint, rules.lukBaseline)).toEqual(
      tiers.map((tier) => ({ id: tier.id, weight: tier.weight })),
    );
    const high = rarityTiersForLuk(tiers, 200, rules.lukRarityShiftPerPoint, rules.lukBaseline);
    const common = high.find((tier) => tier.id === 'common');
    expect(common?.weight).toBeLessThan(5500);
    expect(high.reduce((sum, tier) => sum + tier.weight, 0)).toBe(10000);
  });
});

describe('drop tables', () => {
  it('uses each monster chance and never rolls the class-change hook', () => {
    expect(rules.classChangeEnabled).toBe(false);
    expect(content.loot.classChange.id).toBe('class-change');
    const rng = new SeededRng(11);
    const trials = 8_000;
    for (const monsterId of ['wolf', 'boar', 'bandit', 'slime'] as const) {
      let drops = 0;
      const seen = new Set<string>();
      for (let index = 0; index < trials; index += 1) {
        const item = rollDrop({
          rules,
          rng,
          monsterId,
          luk: rules.lukBaseline,
          multiplier: 1,
          forcedRarity: null,
          nextId: () => `item-${monsterId}-${index}`,
        });
        if (!item) continue;
        drops += 1;
        expect(item.baseId).not.toBe('class-change');
        seen.add(item.baseId);
      }
      const chance = dropChanceFor(rules, monsterId, rules.lukBaseline, 1);
      const mean = chance * trials;
      const sigma = Math.sqrt(mean * (1 - chance));
      expect(Math.abs(drops - mean)).toBeLessThan(sigma * 5);
      expect(seen.size).toBeGreaterThan(1);
    }
  });

  it('gives a higher rarity a strictly larger base stat total', () => {
    for (const base of rules.bases) {
      let previous = 0;
      for (const rarity of RARITY_IDS) {
        const item = createGearItem({
          instanceId: `${base.id}-${rarity}`,
          base,
          rarity,
          rules,
          rng: new SeededRng(1),
        });
        const total = item.lines
          .filter((line) => line.source === 'base')
          .reduce((sum, line) => sum + line.amount, 0);
        expect(total).toBeGreaterThan(previous);
        previous = total;
        expect(item.lines.filter((line) => line.source === 'affix')).toHaveLength(
          rules.affixLines[rarity],
        );
      }
    }
  });
});

describe('gear and artifacts', () => {
  const combatRules: CombatStatRules = {
    maxHpBase: content.combat.player.maxHpBase,
    maxHpPerVit: content.combat.player.maxHpPerVit,
    defencePerVit: content.combat.player.defencePerVit,
    critChancePerLuk: content.combat.critChancePerLuk,
    meleeBase: content.combat.attacks.melee.baseDamage,
    meleeScale: content.combat.attacks.melee.statScale,
    rangedBase: content.combat.attacks.ranged.baseDamage,
    rangedScale: content.combat.attacks.ranged.statScale,
    magicBase: content.combat.attacks.magic.baseDamage,
    magicScale: content.combat.attacks.magic.statScale,
  };

  it('raises derived stats when a weapon is equipped and restores them when it is not', () => {
    const naked = derivedCombat(STARTING, combatRules);
    const sim = arena();
    const sword = give(sim, 'weapon', 'common', 'iron-sword');
    sim.enqueue({ type: 'equip', instanceId: sword });
    sim.tick();
    const worn = sim.getState();
    expect(worn.equipment.weapon).toBe(sword);
    expect(worn.gear.stats.STR).toBeGreaterThanOrEqual(4);
    const boosted = derivedCombat(
      {
        ...STARTING,
        STR: STARTING.STR + worn.gear.stats.STR,
      },
      combatRules,
    );
    expect(boosted.melee).toBeGreaterThan(naked.melee);
    sim.enqueue({ type: 'unequip', slot: 'weapon' });
    sim.tick();
    expect(sim.getState().equipment.weapon).toBeNull();
    expect(sim.getState().gear.stats.STR).toBe(0);
    expect(sim.getState().items.some((item) => item.instanceId === sword)).toBe(true);
  });

  it('returns the previous weapon to the bag when another is equipped', () => {
    const sim = arena();
    const first = give(sim, 'weapon', 'common', 'iron-sword');
    const second = give(sim, 'weapon', 'rare', 'oak-bow');
    sim.enqueue({ type: 'equip', instanceId: first });
    sim.tick();
    sim.enqueue({ type: 'equip', instanceId: second });
    sim.tick();
    const state = sim.getState();
    expect(state.equipment.weapon).toBe(second);
    expect(state.items.map((item) => item.instanceId).sort()).toEqual([first, second].sort());
    expect(state.gear.stats.AGI).toBeGreaterThan(0);
    expect(state.gear.stats.STR).toBe(0);
  });

  it('refuses a 21st bag item and keeps the drop on the ground', () => {
    const sim = arena();
    for (let index = 0; index < rules.capacity; index += 1) {
      give(sim, 'accessory', 'common', 'lucky-charm');
    }
    expect(sim.getState().items).toHaveLength(rules.capacity);
    sim.enqueue({ type: 'spawn-item', rarity: 'epic', slot: 'accessory', baseId: 'lucky-charm' });
    sim.tick();
    expect(sim.getState().items).toHaveLength(rules.capacity);
    expect(sim.getState().ground).toHaveLength(1);
    expect(sim.getState().notices.some((notice) => notice.text === 'Inventory full')).toBe(true);
  });

  it('applies one artifact passive at a time', () => {
    const eye = createArtifactItem({
      instanceId: 'item-eye',
      artifact: rules.artifacts.find((artifact) => artifact.id === 'hunter-eye')!,
      rarity: 'common',
      rules,
    });
    const sip = createArtifactItem({
      instanceId: 'item-sip',
      artifact: rules.artifacts.find((artifact) => artifact.id === 'grave-sip')!,
      rarity: 'unique',
      rules,
    });
    expect(eye.passive).toEqual({ kind: 'crit-chance', critChanceBonus: 0.2 });
    expect(sip.passive?.kind).toBe('heal-on-kill');
    if (sip.passive?.kind === 'heal-on-kill') expect(sip.passive.healOnKill).toBeGreaterThan(8);
    const mods = gearModsFrom([eye, sip], { ...emptyEquipment(), artifact: eye.instanceId });
    expect(mods.critChanceBonus).toBeCloseTo(0.2);
    expect(mods.healOnKillBonus).toBe(0);
  });

  it('feeds lifesteal, heal on kill, crit chance, and move speed into combat', () => {
    const sim = arena({
      critChancePerLuk: 0,
      healOnKill: 14,
      maxHpBase: 80,
      maxHpPerVit: 0,
    });
    const fang = give(sim, 'artifact', 'common', 'glass-fang');
    sim.enqueue({ type: 'equip', instanceId: fang });
    sim.enqueue({ type: 'set-hp', hp: 20 });
    sim.tick();
    expect(sim.getState().gear.lifesteal).toBeCloseTo(0.12);
    const wolf = placeDummy(sim);
    const before = sim.getState().vitals.hp;
    strike(sim, wolf);
    const dealt = 10;
    expect(sim.getState().vitals.hp).toBe(before + Math.floor(dealt * 0.12));

    sim.enqueue({ type: 'unequip', slot: 'artifact' });
    sim.tick();
    const sip = give(sim, 'artifact', 'common', 'grave-sip');
    sim.enqueue({ type: 'equip', instanceId: sip });
    sim.enqueue({ type: 'set-hp', hp: 20 });
    sim.tick();
    const victim = sim.getState().monsters.find((actor) => actor.alive);
    expect(victim).toBeTruthy();
    sim.enqueue({ type: 'set-hp', hp: 20 });
    sim.tick();
    while (sim.getState().monsters.some((actor) => actor.alive && actor.hp > 0)) {
      const point = sim.getState().monsters.find((actor) => actor.alive);
      if (!point) break;
      strike(sim, point);
      if (sim.getState().tick > 80) break;
    }
    expect(sim.getState().vitals.hp).toBe(20 + 14 + 8);

    sim.enqueue({ type: 'unequip', slot: 'artifact' });
    sim.tick();
    const charm = give(sim, 'artifact', 'common', 'wind-charm');
    sim.enqueue({ type: 'equip', instanceId: charm });
    sim.tick();
    expect(sim.getState().gear.moveSpeedMultiplier).toBeCloseTo(1.12);
    const origin = sim.getState().player.x;
    sim.enqueue({ type: 'move', x: 1, y: 0 });
    sim.tick();
    expect(sim.getState().player.x - origin).toBeCloseTo(1.12);

    const eye = give(sim, 'artifact', 'common', 'hunter-eye');
    sim.enqueue({ type: 'equip', instanceId: eye });
    sim.tick();
    expect(sim.getState().gear.critChanceBonus).toBeCloseTo(0.2);
    expect(sim.getState().gear.moveSpeedMultiplier).toBe(1);
  });

  it('keeps gear when the character dies and round-trips it through a save', () => {
    const sim = arena();
    const sword = give(sim, 'weapon', 'legendary', 'iron-sword');
    sim.enqueue({ type: 'equip', instanceId: sword });
    sim.enqueue({ type: 'set-hp', hp: 0 });
    sim.tick();
    expect(sim.getState().vitals.alive).toBe(false);
    expect(sim.getState().equipment.weapon).toBe(sword);
    sim.enqueue({ type: 'respawn' });
    sim.tick();
    expect(sim.getState().vitals.alive).toBe(true);
    expect(sim.getState().equipment.weapon).toBe(sword);
    const save = sim.toSave();
    expect(save.revision).toBe(4);
    expect(parseCharacterSave(save, progression)).toEqual(save);
    const next = arena();
    next.restore(save);
    expect(next.getState().equipment.weapon).toBe(sword);
    expect(next.getState().gear.stats.STR).toBeGreaterThan(0);
    expect(freshCharacterSave().items).toEqual([]);
  });
});

function give(sim: Simulation, slot: string, rarity: string, baseId: string): string {
  const before = new Set(sim.getState().items.map((item) => item.instanceId));
  sim.enqueue({ type: 'spawn-item', slot, rarity, baseId });
  sim.tick();
  const item = sim.getState().items.find((candidate) => !before.has(candidate.instanceId));
  if (!item) throw new Error(`spawn failed for ${baseId}`);
  return item.instanceId;
}

function strike(sim: Simulation, point: { x: number; y: number }): void {
  sim.enqueue({ type: 'aim', x: point.x, y: point.y });
  sim.enqueue({ type: 'attack', style: 'melee' });
  sim.tick();
  sim.tick();
  sim.tick();
  sim.tick();
}

function placeDummy(sim: Simulation): { x: number; y: number } {
  sim.enqueue({ type: 'spawn-monster', monsterId: 'wolf' });
  sim.tick();
  const actor = [...sim.getState().monsters].reverse().find((candidate) => candidate.alive);
  if (!actor) throw new Error('dummy was not spawned');
  return { x: actor.x, y: actor.y };
}

function arena(patch: Partial<CombatRules> = {}): Simulation {
  const combat = combatOptions(patch);
  return new Simulation({
    seed: 3,
    moveSpeedPerTick: 1,
    spawn: { x: 5, y: 5 },
    zones: [field()],
    startingZone: 'field',
    startingSpawn: 'default',
    bodyRadius: 0.3,
    combat,
    progression,
    loot: rules,
  });
}

function field(): ZoneMap {
  return {
    id: 'field',
    width: 20,
    height: 20,
    tileWidth: 64,
    tileHeight: 32,
    ground: [],
    props: [],
    blockers: [],
    triggers: [],
    spawns: [{ id: 'default', x: 5, y: 5 }],
    markers: [],
  };
}

function combatOptions(patch: Partial<CombatRules>): CombatOptions {
  const attacks = content.combat.attacks;
  const base: CombatRules = {
    minDamage: 1,
    hurtFlashTicks: 2,
    feedbackTicks: 8,
    homeArrive: 0.4,
    critChancePerLuk: 0,
    critMultiplier: content.combat.critMultiplier,
    maxHpBase: 80,
    maxHpPerVit: 0,
    defencePerVit: 0,
    healOnKill: content.combat.player.healOnKill,
    attacks: {
      melee: {
        ...attacks.melee,
        baseDamage: 10,
        statScale: 0,
        cooldownTicks: 1,
        reach: 1.2,
        radius: 1,
      },
      magic: attacks.magic,
      ranged: attacks.ranged,
      dodge: attacks.dodge,
    },
  };
  return {
    stats: STARTING,
    rules: { ...base, ...patch, attacks: patch.attacks ?? base.attacks },
    monsters: [wolf()],
    camps: [],
    spawnSalt: 1,
    spawnGridStep: 0.5,
  };
}

function wolf(): MonsterDef {
  return {
    id: 'wolf',
    name: 'Wolf',
    hp: 100,
    damage: 0,
    defence: 0,
    attackRange: 1.2,
    attackCooldownTicks: 8,
    aggroRadius: 0.1,
    leashRadius: 12,
    moveSpeedPerTick: 0,
    bodyRadius: 0.3,
    respawnTicks: 30,
    count: 1,
    xp: 0,
    attackWindupTicks: 0,
  };
}
