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
import { clearReach, nearestFree } from '../world/collision.ts';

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
  it('uses each monster chance and never drops Class Change from a monster', () => {
    expect(rules.classChangeEnabled).toBe(true);
    expect(content.loot.classChange.monsterDrops).toBe(false);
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
    expect(save.revision).toBe(10);
    expect(parseCharacterSave(save, progression)).toEqual(save);
    const next = arena();
    next.restore(save);
    expect(next.getState().equipment.weapon).toBe(sword);
    expect(next.getState().gear.stats.STR).toBeGreaterThan(0);
    expect(freshCharacterSave().items).toEqual([]);
  });
});

describe('drop placement', () => {
  it('lands a bag drop short of a wall instead of behind it', () => {
    // A wall one tile ahead of the player, facing +x. The 1.3-tile drop offset
    // would land inside or past it.
    const sim = arena({}, [{ kind: 'aabb', minX: 6, minY: 0, maxX: 7, maxY: 20 }]);
    const sword = give(sim, 'weapon', 'common', 'iron-sword');
    sim.enqueue({ type: 'aim', x: 9, y: 5 });
    sim.enqueue({ type: 'drop-item', instanceId: sword });
    sim.tick();
    const drop = sim.getState().ground.find((entry) => entry.item.instanceId === sword);
    expect(drop).toBeTruthy();
    if (!drop) return;
    expect(drop.x).toBeLessThanOrEqual(6 - 0.3 + 1e-6);
    expect(drop.x).toBeGreaterThan(5);
    expect(drop.y).toBeCloseTo(5);
  });

  it('keeps the full 1.3-tile offset on open ground', () => {
    const sim = arena();
    const sword = give(sim, 'weapon', 'common', 'iron-sword');
    sim.enqueue({ type: 'aim', x: 9, y: 5 });
    sim.enqueue({ type: 'drop-item', instanceId: sword });
    sim.tick();
    const drop = sim.getState().ground.find((entry) => entry.item.instanceId === sword);
    expect(drop?.x).toBeCloseTo(5 + rules.dropOffset);
  });

  it('turns away from a wall the player is hugging', () => {
    const sim = arena({}, [{ kind: 'aabb', minX: 5.3, minY: 0, maxX: 6, maxY: 20 }]);
    const sword = give(sim, 'weapon', 'common', 'iron-sword');
    sim.enqueue({ type: 'aim', x: 9, y: 5 });
    sim.enqueue({ type: 'drop-item', instanceId: sword });
    sim.tick();
    const drop = sim.getState().ground.find((entry) => entry.item.instanceId === sword);
    expect(drop).toBeTruthy();
    expect(drop?.x).toBeLessThanOrEqual(5 + 1e-6);
    expect(Math.hypot((drop?.x ?? 5) - 5, (drop?.y ?? 5) - 5)).toBeGreaterThan(rules.pickupRadius);
  });

  it('keeps the item in the bag when the player is boxed in', () => {
    const sim = arena({}, [
      { kind: 'aabb', minX: 5.6, minY: 0, maxX: 6.5, maxY: 20 },
      { kind: 'aabb', minX: 3.5, minY: 0, maxX: 4.4, maxY: 20 },
      { kind: 'aabb', minX: 0, minY: 5.6, maxX: 20, maxY: 6.5 },
      { kind: 'aabb', minX: 0, minY: 3.5, maxX: 20, maxY: 4.4 },
    ]);
    const sword = give(sim, 'weapon', 'common', 'iron-sword');
    sim.enqueue({ type: 'drop-item', instanceId: sword });
    sim.tick();
    expect(sim.getState().items.some((item) => item.instanceId === sword)).toBe(true);
    expect(sim.getState().ground).toHaveLength(0);
    expect(sim.getState().notices.some((notice) => notice.text.startsWith('No room'))).toBe(true);
  });

  it('moves a drop out of a blocker to the nearest open point', () => {
    const shapes = [{ kind: 'aabb' as const, minX: 4, minY: 4, maxX: 6, maxY: 6 }];
    const point = nearestFree({ x: 5.9, y: 5 }, 0.3, shapes, {
      minX: 0,
      minY: 0,
      maxX: 20,
      maxY: 20,
    });
    expect(point).not.toBeNull();
    expect(point?.x).toBeGreaterThanOrEqual(6.3 - 1e-6);
    expect(point?.x).toBeLessThan(6.5);
    expect(clearReach({ x: 2, y: 5 }, { x: 9, y: 5 }, 0.3, shapes).x).toBeCloseTo(3.7, 1);
  });
});

describe('gear limits', () => {
  it('clamps passive amounts, line amounts, and move speed from a hand-edited save', () => {
    const save = freshCharacterSave();
    const charm = createArtifactItem({
      instanceId: 'item-1',
      artifact: rules.artifacts.find((artifact) => artifact.id === 'wind-charm')!,
      rarity: 'common',
      rules,
    });
    const sword = createGearItem({
      instanceId: 'item-2',
      base: rules.bases.find((base) => base.id === 'iron-sword')!,
      rarity: 'common',
      rules,
      rng: new SeededRng(1),
    });
    const edited = {
      ...save,
      items: [
        { ...charm, passive: { kind: 'move-speed', moveSpeedMultiplier: 1e-9 } },
        { ...sword, lines: [{ stat: 'STR', amount: 1_000_000, source: 'base' }] },
        {
          ...charm,
          instanceId: 'item-3',
          passive: { kind: 'lifesteal', lifesteal: 50 },
        },
        {
          ...charm,
          instanceId: 'item-4',
          passive: { kind: 'crit-chance', critChanceBonus: 9 },
        },
        {
          ...charm,
          instanceId: 'item-5',
          passive: { kind: 'heal-on-kill', healOnKill: 99_999 },
        },
      ],
      equipment: { ...emptyEquipment(), artifact: 'item-1', weapon: 'item-2' },
      nextItemSerial: 6,
    };
    const parsed = parseCharacterSave(edited, progression);
    expect(parsed.items[0]?.passive).toEqual({ kind: 'move-speed', moveSpeedMultiplier: 0.5 });
    expect(parsed.items[1]?.lines[0]?.amount).toBe(100);
    expect(parsed.items[2]?.passive).toEqual({ kind: 'lifesteal', lifesteal: 1 });
    expect(parsed.items[3]?.passive).toEqual({ kind: 'crit-chance', critChanceBonus: 1 });
    expect(parsed.items[4]?.passive).toEqual({ kind: 'heal-on-kill', healOnKill: 500 });

    const sim = arena();
    sim.restore(parsed);
    expect(sim.getState().gear.moveSpeedMultiplier).toBe(0.5);
    const origin = sim.getState().player.x;
    sim.enqueue({ type: 'move', x: 1, y: 0 });
    sim.tick();
    expect(sim.getState().player.x - origin).toBeCloseTo(0.5);
  });

  it('rejects an absurd item count and trims an over-full bag to capacity on restore', () => {
    const save = freshCharacterSave();
    const make = (index: number) =>
      createGearItem({
        instanceId: `item-${index}`,
        base: rules.bases.find((base) => base.id === 'lucky-charm')!,
        rarity: 'common',
        rules,
        rng: new SeededRng(1),
      });
    const huge = { ...save, items: Array.from({ length: 300 }, (_, i) => make(i + 1)) };
    expect(() => parseCharacterSave({ ...huge, nextItemSerial: 400 }, progression)).toThrow();
    const over = {
      ...save,
      items: Array.from({ length: rules.capacity + 5 }, (_, i) => make(i + 1)),
      equipment: { ...emptyEquipment(), accessory: `item-${rules.capacity + 5}` },
      nextItemSerial: rules.capacity + 6,
    };
    const sim = arena();
    sim.restore(parseCharacterSave(over, progression));
    const state = sim.getState();
    expect(state.equipment.accessory).toBe(`item-${rules.capacity + 5}`);
    expect(state.items).toHaveLength(rules.capacity + 1);
  });

  it('caps live ground items at 64 by fading the oldest, never a Class Change (M6 QA)', () => {
    const sim = arena();
    for (let index = 0; index < rules.capacity; index += 1) {
      give(sim, 'accessory', 'common', 'lucky-charm');
    }
    sim.enqueue({ type: 'spawn-class-change', rarity: 'epic' });
    sim.tick();
    const stone = sim.getState().ground.find((drop) => drop.item.baseId === 'class-change');
    if (!stone) throw new Error('no Class Change on the ground');
    for (let index = 0; index < 70; index += 1) {
      sim.enqueue({
        type: 'spawn-item',
        rarity: 'common',
        slot: 'accessory',
        baseId: 'lucky-charm',
      });
      sim.tick();
    }
    const ground = sim.getState().ground;
    expect(ground).toHaveLength(64);
    expect(ground.some((drop) => drop.item.instanceId === stone.item.instanceId)).toBe(true);
    expect(
      sim
        .getState()
        .notices.some((notice) => /^Too many drops on the ground: .+ faded$/.test(notice.text)),
    ).toBe(true);
    // The newest drop is always kept.
    const newest = Math.max(...ground.map((drop) => drop.spawnedTick));
    expect(newest).toBe(sim.getState().tick);
  });

  it('drops saved ground items that sit in a wall or off the map on restore (M6 QA)', () => {
    const wall = { kind: 'aabb' as const, minX: 8, minY: 8, maxX: 10, maxY: 10 };
    const sim = arena({}, [wall]);
    const item = (index: number) =>
      createGearItem({
        instanceId: `item-${index}`,
        base: rules.bases.find((base) => base.id === 'lucky-charm')!,
        rarity: 'common',
        rules,
        rng: new SeededRng(1),
      });
    const save = {
      ...freshCharacterSave(),
      nextItemSerial: 10,
      ground: [
        { zoneId: 'field', x: 2, y: 2, item: item(1), ticksLeft: 500 },
        { zoneId: 'field', x: 9, y: 9, item: item(2), ticksLeft: 500 },
        { zoneId: 'field', x: 30, y: 3, item: item(3), ticksLeft: 500 },
      ],
    };
    sim.restore(parseCharacterSave(save, progression));
    expect(sim.getState().ground.map((drop) => drop.item.instanceId)).toEqual(['item-1']);
  });

  it('clamps a saved ground timer to the 2400-tick drop lifetime on load (M6 QA L3)', () => {
    expect(rules.dropLifetimeTicks).toBe(2400);
    const sim = arena();
    const item = createGearItem({
      instanceId: 'item-1',
      base: rules.bases.find((base) => base.id === 'lucky-charm')!,
      rarity: 'common',
      rules,
      rng: new SeededRng(1),
    });
    const save = {
      ...freshCharacterSave(),
      nextItemSerial: 5,
      ground: [{ zoneId: 'field', x: 2, y: 2, item, ticksLeft: 72_000 }],
    };
    const parsed = parseCharacterSave(save, progression);
    expect(parsed.ground[0]?.ticksLeft).toBe(72_000);
    sim.restore(parsed);
    expect(sim.toSave().ground[0]?.ticksLeft).toBe(2400);
  });

  it('clamps worn-gear totals even when items bypass the save', () => {
    const mods = gearModsFrom(
      [
        {
          instanceId: 'item-1',
          baseId: 'wind-charm',
          name: 'Wind Charm',
          slot: 'artifact',
          rarity: 'common',
          color: '#ffffff',
          lines: [],
          passive: { kind: 'move-speed', moveSpeedMultiplier: 1e-9 },
        },
      ],
      { ...emptyEquipment(), artifact: 'item-1' },
    );
    expect(mods.moveSpeedMultiplier).toBe(0.5);
  });
});

describe('gear heal cap', () => {
  it('caps lifesteal plus artifact heal-on-kill to 10% of max HP per second', () => {
    const sim = arena({
      healOnKill: 14,
      maxHpBase: 120,
      maxHpPerVit: 0,
      gearHealCap: { periodTicks: 20, maxHpFraction: 0.1 },
      attacks: {
        ...combatOptions({}).rules.attacks,
        melee: { ...combatOptions({}).rules.attacks.melee, baseDamage: 200 },
      },
    });
    const fang = createArtifactItem({
      instanceId: 'item-fang',
      artifact: rules.artifacts.find((artifact) => artifact.id === 'glass-fang')!,
      rarity: 'unique',
      rules,
    });
    expect(fang.passive?.kind).toBe('lifesteal');
    const save = { ...sim.toSave(), items: [fang], nextItemSerial: 50 };
    save.equipment = { ...emptyEquipment(), artifact: 'item-fang' };
    sim.restore(parseCharacterSave(save, progression));
    sim.enqueue({ type: 'set-hp', hp: 10 });
    sim.tick();
    const wolf = placeDummy(sim);
    strike(sim, wolf);
    // 100 damage dealt (the wolf has 100 HP) at 33% lifesteal would heal 33.
    // Base heal on kill 14 is not capped; the gear part is capped at 12.
    expect(sim.getState().vitals.hp).toBe(10 + 14 + 12);
  });

  it('leaves the base heal on kill alone and refills the budget each second', () => {
    const sim = arena({
      healOnKill: 14,
      maxHpBase: 120,
      maxHpPerVit: 0,
      gearHealCap: { periodTicks: 20, maxHpFraction: 0.1 },
    });
    const sip = createArtifactItem({
      instanceId: 'item-sip',
      artifact: rules.artifacts.find((artifact) => artifact.id === 'grave-sip')!,
      rarity: 'unique',
      rules,
    });
    const bonus = sip.passive?.kind === 'heal-on-kill' ? sip.passive.healOnKill : 0;
    expect(14 + bonus).toBe(36);
    const save = { ...sim.toSave(), items: [sip], nextItemSerial: 50 };
    save.equipment = { ...emptyEquipment(), artifact: 'item-sip' };
    sim.restore(parseCharacterSave(save, progression));
    sim.enqueue({ type: 'set-hp', hp: 10 });
    sim.tick();
    placeDummy(sim);
    let guard = 0;
    while (sim.getState().monsters.some((actor) => actor.alive) && guard < 60) {
      const target = sim.getState().monsters.find((actor) => actor.alive);
      if (!target) break;
      strike(sim, target);
      guard += 1;
    }
    expect(sim.getState().vitals.hp).toBe(10 + 14 + 12);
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

function arena(patch: Partial<CombatRules> = {}, blockers: ZoneMap['blockers'] = []): Simulation {
  const combat = combatOptions(patch);
  return new Simulation({
    seed: 3,
    moveSpeedPerTick: 1,
    spawn: { x: 5, y: 5 },
    zones: [field(blockers)],
    startingZone: 'field',
    startingSpawn: 'default',
    bodyRadius: 0.3,
    combat,
    progression,
    loot: rules,
  });
}

function field(blockers: ZoneMap['blockers'] = []): ZoneMap {
  return {
    id: 'field',
    width: 20,
    height: 20,
    tileWidth: 64,
    tileHeight: 32,
    ground: [],
    props: [],
    blockers,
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
