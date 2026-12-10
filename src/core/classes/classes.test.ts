import { describe, expect, it } from 'vitest';
import { loadShippedContent } from '../content/shipped.ts';
import { RARITY_IDS, type RarityId } from '../loot/types.ts';
import { SeededRng } from '../rng.ts';
import { parseCharacterSave } from '../save/character.ts';
import { BAG_FULL_TURN_IN, CLASSED_TURN_IN, CLASSLESS_CLASS_CHANGE } from '../simulation.ts';
import type { Simulation } from '../simulation.ts';
import {
  classBonusStats,
  classRulesFromContent,
  eligibleClasses,
  rollClassRarity,
  skillSlots,
} from './rules.ts';
import { run, shippedClassWorld } from './world.fixture.ts';

const content = loadShippedContent();
const rules = classRulesFromContent(content);
const SPECIAL = 'special-class-quest';
const TOWN = 'class-change-town-quest';

function stats(values: Partial<Record<'STR' | 'AGI' | 'INT' | 'VIT' | 'DEX' | 'LUK', number>>) {
  return { STR: 10, AGI: 10, INT: 10, VIT: 10, DEX: 10, LUK: 10, ...values };
}

function questStatus(sim: Simulation, id: string): string | undefined {
  return sim.getState().quests.find((quest) => quest.id === id)?.status;
}

function notices(sim: Simulation): string[] {
  return sim.getState().notices.map((notice) => notice.text);
}

/** Level 20 (the cap): every stat 48 with 95 free points to spend. */
function levelUp(sim: Simulation): void {
  sim.enqueue({ type: 'set-level', level: 20 });
  run(sim);
}

function spend(sim: Simulation, points: Partial<Record<'STR' | 'AGI' | 'INT' | 'VIT', number>>) {
  sim.enqueue({
    type: 'allocate',
    points: { STR: 0, AGI: 0, INT: 0, VIT: 0, DEX: 0, LUK: 0, ...points },
  });
  run(sim);
}

function classChangeIn(sim: Simulation): string | undefined {
  return sim.getState().items.find((item) => item.baseId === 'class-change')?.instanceId;
}

describe('class rules from content', () => {
  it('reads three classes with two base skills and one Legendary+ skill each', () => {
    expect(rules.classes.map((entry) => [entry.id, entry.skills.map((skill) => skill.id)])).toEqual(
      [
        ['warrior', ['cleave', 'shield-bash', 'whirlwind']],
        ['archer', ['multi-shot', 'roll-back', 'arrow-rain']],
        ['mage', ['fireball', 'frost-nova', 'meteor']],
      ],
    );
    for (const entry of rules.classes) {
      expect(entry.skills.map((skill) => skill.tier)).toEqual(['base', 'base', 'extra']);
    }
    expect(rules.hotkeys).toEqual(['KeyQ', 'KeyF', 'KeyR']);
    expect(rules.questRarities).toEqual(['legendary', 'mythical', 'unique']);
    expect(content.classes.tuning.status).toBe('proposed');
  });

  it('keeps the approved Path A thresholds', () => {
    expect(rules.classes.map((entry) => [entry.id, entry.thresholds])).toEqual([
      ['warrior', { STR: 60, VIT: 40 }],
      ['archer', { AGI: 60, DEX: 40 }],
      ['mage', { INT: 60, DEX: 40 }],
    ]);
  });
});

describe('Path A eligibility', () => {
  it('offers a class only when every threshold is met, and nothing to a classed character', () => {
    expect(eligibleClasses(stats({}), null, rules)).toEqual([]);
    expect(eligibleClasses(stats({ STR: 60, VIT: 39 }), null, rules)).toEqual([]);
    expect(eligibleClasses(stats({ STR: 60, VIT: 40 }), null, rules)).toEqual(['warrior']);
    expect(eligibleClasses(stats({ STR: 60, VIT: 40, AGI: 60, DEX: 40 }), null, rules)).toEqual([
      'warrior',
      'archer',
    ]);
    const everything = stats({ STR: 60, VIT: 40, AGI: 60, INT: 60, DEX: 40 });
    expect(eligibleClasses(everything, null, rules)).toEqual(['warrior', 'archer', 'mage']);
    expect(eligibleClasses(everything, { id: 'mage', rarity: 'epic' }, rules)).toEqual([]);
  });
});

describe('threshold stats (M6 QA: base + level + allocated)', () => {
  it('counts base, level growth and allocated points, but not gear', () => {
    const { sim } = shippedClassWorld();
    levelUp(sim);
    // Level 20: 10 base + 2 × 19 = 48 everywhere, under STR 60.
    expect(sim.getState().progress.stats.STR).toBe(48);
    expect(sim.getState().classOffer).toEqual([]);
    spend(sim, { STR: 11 });
    expect(sim.getState().classOffer).toEqual([]);
    // A weapon does not change the stats the threshold reads.
    sim.enqueue({ type: 'spawn-item', rarity: 'unique', slot: 'weapon' });
    run(sim, 2);
    const weapon = sim.getState().items.find((entry) => entry.slot === 'weapon')?.instanceId;
    sim.enqueue({ type: 'equip', instanceId: weapon ?? '' });
    run(sim);
    expect(Object.values(sim.getState().equipment)).toContain(weapon);
    expect(sim.getState().progress.stats.STR).toBe(59);
    expect(sim.getState().classOffer).toEqual([]);
    spend(sim, { STR: 1 });
    expect(sim.getState().classOffer).toEqual(['warrior']);
  });

  it('names the class with the right article: an Epic, a Unique', () => {
    const { sim } = shippedClassWorld();
    sim.enqueue({ type: 'set-class', classId: 'warrior', rarity: 'epic' });
    run(sim);
    expect(notices(sim)).toContain('You are now an Epic Warrior');
    sim.enqueue({ type: 'set-class', classId: 'mage', rarity: 'unique' });
    run(sim);
    expect(notices(sim)).toContain('You are now a Unique Mage');
  });
});

describe('class rarity rolls', () => {
  it('Path A uses the approved odds', () => {
    const rng = new SeededRng(99);
    const counts = new Map<RarityId, number>();
    const trials = 100_000;
    for (let index = 0; index < trials; index += 1) {
      const rarity = rollClassRarity(rng, rules, null, null);
      counts.set(rarity, (counts.get(rarity) ?? 0) + 1);
    }
    const expected: Record<RarityId, number> = {
      common: 0.55,
      rare: 0.28,
      epic: 0.12,
      legendary: 0.04,
      mythical: 0.009,
      unique: 0.001,
    };
    for (const id of RARITY_IDS) {
      const share = (counts.get(id) ?? 0) / trials;
      const sigma = Math.sqrt((expected[id] * (1 - expected[id])) / trials);
      expect(Math.abs(share - expected[id])).toBeLessThan(sigma * 5 + 1e-4);
    }
  });

  it('Path B rolls only Legendary, Mythical, or Unique, in the approved ratio', () => {
    const rng = new SeededRng(5);
    const counts = new Map<RarityId, number>();
    const trials = 50_000;
    for (let index = 0; index < trials; index += 1) {
      const rarity = rollClassRarity(rng, rules, rules.questRarities, null);
      counts.set(rarity, (counts.get(rarity) ?? 0) + 1);
    }
    expect([...counts.keys()].sort()).toEqual(['legendary', 'mythical', 'unique']);
    // 400 : 90 : 10 of 500.
    expect((counts.get('legendary') ?? 0) / trials).toBeCloseTo(0.8, 1);
    expect((counts.get('mythical') ?? 0) / trials).toBeCloseTo(0.18, 1);
  });

  it('a forced debug rarity wins, raised to Legendary on Path B', () => {
    const rng = new SeededRng(1);
    expect(rollClassRarity(rng, rules, null, 'unique')).toBe('unique');
    expect(rollClassRarity(rng, rules, null, 'common')).toBe('common');
    expect(rollClassRarity(rng, rules, rules.questRarities, 'common')).toBe('legendary');
    expect(rollClassRarity(rng, rules, rules.questRarities, 'mythical')).toBe('mythical');
  });
});

describe('class rarity benefits', () => {
  it('higher rarity gives strictly bigger class base stats and a better look', () => {
    for (const entry of rules.classes) {
      let previousTotal = -1;
      let previousLook = -1;
      for (const rarity of RARITY_IDS) {
        const bonus = classBonusStats({ id: entry.id, rarity }, rules);
        const total = Object.values(bonus).reduce((sum, value) => sum + value, 0);
        expect(total).toBeGreaterThan(previousTotal);
        previousTotal = total;
        const look = rules.looks[rarity];
        const score = look.tint + look.glow + look.aura;
        expect(score).toBeGreaterThan(previousLook);
        previousLook = score;
      }
    }
    expect(classBonusStats(null, rules)).toEqual(
      stats({ STR: 0, AGI: 0, INT: 0, VIT: 0, DEX: 0, LUK: 0 }),
    );
  });

  it('gives the extra skill only at Legendary or above, or with the debug unlock', () => {
    for (const rarity of RARITY_IDS) {
      const slots = skillSlots({ id: 'warrior', rarity }, rules);
      expect(slots.map((slot) => slot.unlocked)).toEqual([
        true,
        true,
        ['legendary', 'mythical', 'unique'].includes(rarity),
      ]);
    }
    expect(skillSlots({ id: 'mage', rarity: 'common' }, rules, true)[2]?.unlocked).toBe(true);
    expect(skillSlots(null, rules)).toEqual([]);
  });
});

describe('classes in the simulation', () => {
  it('spawns classless with no skills and all three basic attacks', () => {
    const { sim } = shippedClassWorld();
    expect(sim.getState().characterClass).toBeNull();
    expect(sim.skillView()).toEqual([]);
    for (const style of ['melee', 'magic', 'ranged'] as const) {
      sim.enqueue({ type: 'attack', style });
      run(sim, 30);
      expect(sim.getState().lastAttack?.style).toBe(style);
    }
  });

  it('Path A: offers the qualifying class, rolls its rarity, and never switches a classed player', () => {
    const { sim } = shippedClassWorld();
    levelUp(sim);
    expect(sim.getState().classOffer).toEqual([]);
    spend(sim, { STR: 12 });
    expect(sim.getState().classOffer).toEqual(['warrior']);
    expect(notices(sim).some((text) => text.startsWith('Class unlocked: Warrior'))).toBe(true);
    // A class the stats do not reach is refused.
    sim.enqueue({ type: 'unlock-class', classId: 'mage' });
    run(sim);
    expect(sim.getState().characterClass).toBeNull();
    const hpBefore = sim.getState().vitals.maxHp;
    sim.enqueue({ type: 'unlock-class', classId: 'warrior' });
    run(sim);
    const chosen = sim.getState().characterClass;
    expect(chosen?.id).toBe('warrior');
    expect(RARITY_IDS).toContain(chosen?.rarity);
    expect(sim.getState().vitals.maxHp).toBeGreaterThan(hpBefore);
    expect(sim.getState().classOffer).toEqual([]);
    // Now qualifying for Archer too changes nothing.
    spend(sim, { AGI: 12 });
    expect(sim.getState().classOffer).toEqual([]);
    sim.enqueue({ type: 'unlock-class', classId: 'archer' });
    run(sim);
    expect(sim.getState().characterClass).toEqual(chosen);
  });

  it('Path A: when two classes qualify at once, the player picks one', () => {
    const { sim } = shippedClassWorld();
    levelUp(sim);
    spend(sim, { STR: 12, AGI: 12 });
    expect(sim.getState().classOffer).toEqual(['warrior', 'archer']);
    expect(sim.getState().characterClass).toBeNull();
    expect(notices(sim).some((text) => text.startsWith('Classes unlocked: choose one'))).toBe(true);
    sim.enqueue({ type: 'unlock-class', classId: 'archer' });
    run(sim);
    expect(sim.getState().characterClass?.id).toBe('archer');
  });

  it('Path A: a forced debug rarity applies to the roll', () => {
    const { sim } = shippedClassWorld();
    levelUp(sim);
    spend(sim, { INT: 12 });
    sim.enqueue({ type: 'set-forced-rarity', rarity: 'unique' });
    sim.enqueue({ type: 'unlock-class', classId: 'mage' });
    run(sim);
    expect(sim.getState().characterClass).toEqual({ id: 'mage', rarity: 'unique' });
    expect(sim.skillView().map((slot) => slot.unlocked)).toEqual([true, true, true]);
  });

  it('Path B: classless turn-in lets the player choose a class at Legendary or above', () => {
    const seen = new Set<string>();
    for (let seed = 1; seed <= 40; seed += 1) {
      const { sim } = shippedClassWorld(seed);
      sim.enqueue({ type: 'accept-quest', questId: SPECIAL });
      sim.enqueue({ type: 'complete-quest', questId: SPECIAL });
      sim.enqueue({ type: 'turn-in-quest', questId: SPECIAL });
      run(sim);
      expect(questStatus(sim, SPECIAL)).toBe('done');
      expect(sim.getState().classChoicePending).toBe(true);
      expect(sim.getState().characterClass).toBeNull();
      sim.enqueue({ type: 'choose-class', classId: seed % 2 ? 'mage' : 'warrior' });
      run(sim);
      const chosen = sim.getState().characterClass;
      expect(chosen?.id).toBe(seed % 2 ? 'mage' : 'warrior');
      expect(['legendary', 'mythical', 'unique']).toContain(chosen?.rarity);
      seen.add(chosen?.rarity ?? '');
      expect(sim.getState().classChoicePending).toBe(false);
      // A second choice does nothing.
      sim.enqueue({ type: 'choose-class', classId: 'archer' });
      run(sim);
      expect(sim.getState().characterClass).toEqual(chosen);
    }
    expect(seen.has('legendary')).toBe(true);
  });

  it('Path B: the boss kill is the objective', () => {
    const { sim } = shippedClassWorld();
    sim.enqueue({ type: 'accept-quest', questId: SPECIAL });
    run(sim);
    sim.enqueue({ type: 'kill-boss' });
    run(sim, 2);
    expect(questStatus(sim, SPECIAL)).toBe('ready');
  });

  it('Path B: a classed player cannot complete it until a Class Change makes them classless', () => {
    const { sim } = shippedClassWorld();
    sim.enqueue({ type: 'set-class', classId: 'warrior', rarity: 'common' });
    sim.enqueue({ type: 'accept-quest', questId: SPECIAL });
    run(sim);
    // US-15: with a class, neither the boss kill nor the debug Complete makes it READY.
    sim.enqueue({ type: 'kill-boss' });
    run(sim, 3);
    expect(sim.getState().world.bossKills).toBe(1);
    expect(questStatus(sim, SPECIAL)).toBe('active');
    expect(notices(sim).some((text) => text.includes('classless only'))).toBe(true);
    sim.enqueue({ type: 'complete-quest', questId: SPECIAL });
    run(sim);
    expect(questStatus(sim, SPECIAL)).toBe('active');
    const levelBefore = sim.getState().progress.level;
    sim.enqueue({ type: 'turn-in-quest', questId: SPECIAL });
    run(sim);
    expect(questStatus(sim, SPECIAL)).toBe('active');
    expect(sim.getState().classChoicePending).toBe(false);

    sim.enqueue({ type: 'spawn-class-change', rarity: 'epic' });
    run(sim, 2);
    const item = classChangeIn(sim);
    expect(item).toBeDefined();
    // It is used, never worn.
    sim.enqueue({ type: 'equip', instanceId: item ?? '' });
    run(sim);
    expect(Object.values(sim.getState().equipment)).not.toContain(item);
    sim.enqueue({ type: 'use-item', itemId: item ?? '' });
    run(sim);
    expect(sim.getState().characterClass).toBeNull();
    expect(classChangeIn(sim)).toBeUndefined();
    expect(sim.getState().progress.level).toBe(levelBefore);

    // Classless again: the objective can be met and turned in.
    sim.enqueue({ type: 'complete-quest', questId: SPECIAL });
    run(sim);
    expect(questStatus(sim, SPECIAL)).toBe('ready');
    sim.enqueue({ type: 'turn-in-quest', questId: SPECIAL });
    sim.enqueue({ type: 'choose-class', classId: 'archer' });
    run(sim);
    expect(sim.getState().characterClass?.id).toBe('archer');
    expect(['legendary', 'mythical', 'unique']).toContain(sim.getState().characterClass?.rarity);
  });

  it('a READY Calling still cannot be turned in after picking a class by stats', () => {
    const { sim } = shippedClassWorld();
    sim.enqueue({ type: 'accept-quest', questId: SPECIAL });
    sim.enqueue({ type: 'complete-quest', questId: SPECIAL });
    run(sim);
    expect(questStatus(sim, SPECIAL)).toBe('ready');
    sim.enqueue({ type: 'set-class', classId: 'mage', rarity: 'common' });
    sim.enqueue({ type: 'turn-in-quest', questId: SPECIAL });
    run(sim);
    expect(questStatus(sim, SPECIAL)).toBe('ready');
    expect(notices(sim)).toContain(CLASSED_TURN_IN);
  });

  it('Class Change keeps level, stats, gear, gold, and quests, and reopens a done class quest', () => {
    const { sim } = shippedClassWorld();
    levelUp(sim);
    spend(sim, { STR: 12 });
    sim.enqueue({ type: 'spawn-item', rarity: 'rare', slot: 'weapon' });
    run(sim, 2);
    const weapon = sim.getState().items.find((entry) => entry.slot === 'weapon')?.instanceId;
    sim.enqueue({ type: 'equip', instanceId: weapon ?? '' });
    sim.enqueue({ type: 'accept-quest', questId: SPECIAL });
    sim.enqueue({ type: 'complete-quest', questId: SPECIAL });
    sim.enqueue({ type: 'turn-in-quest', questId: SPECIAL });
    run(sim);
    sim.enqueue({ type: 'choose-class', classId: 'warrior' });
    run(sim);
    expect(questStatus(sim, SPECIAL)).toBe('done');
    const before = sim.getState();
    sim.enqueue({ type: 'spawn-class-change', rarity: 'legendary' });
    run(sim, 2);
    sim.enqueue({ type: 'use-item', itemId: classChangeIn(sim) ?? '' });
    run(sim);
    const after = sim.getState();
    expect(after.characterClass).toBeNull();
    expect(after.progress.level).toBe(before.progress.level);
    expect(after.progress.stats).toEqual(before.progress.stats);
    expect(after.progress.allocated).toEqual(before.progress.allocated);
    expect(after.equipment).toEqual(before.equipment);
    expect(after.gold).toBe(before.gold);
    expect(after.vitals.xp).toBe(before.vitals.xp);
    // The special class quest is offered again; Path A offers return too.
    expect(questStatus(sim, SPECIAL)).toBe('available');
    expect(after.classOffer).toEqual(['warrior']);
  });

  it('using Class Change while classless keeps the item', () => {
    const { sim } = shippedClassWorld();
    sim.enqueue({ type: 'spawn-class-change', rarity: 'epic' });
    run(sim, 2);
    const item = classChangeIn(sim);
    sim.enqueue({ type: 'use-item', itemId: item ?? '' });
    run(sim);
    expect(classChangeIn(sim)).toBe(item);
    expect(notices(sim)).toContain(CLASSLESS_CLASS_CHANGE);
  });

  it('keeps the class through death and respawn', () => {
    const { sim } = shippedClassWorld();
    sim.enqueue({ type: 'set-class', classId: 'mage', rarity: 'mythical' });
    sim.enqueue({ type: 'set-hp', hp: 0 });
    run(sim);
    sim.enqueue({ type: 'respawn' });
    run(sim);
    expect(sim.getState().vitals.alive).toBe(true);
    expect(sim.getState().characterClass).toEqual({ id: 'mage', rarity: 'mythical' });
  });

  it('saves the class, its rarity, and a pending choice, and restores them', () => {
    const { sim, progression } = shippedClassWorld();
    sim.enqueue({ type: 'set-class', classId: 'archer', rarity: 'epic' });
    run(sim);
    const save = sim.toSave();
    expect(save.class).toEqual({ id: 'archer', rarity: 'epic' });
    expect(parseCharacterSave(save, progression)).toEqual(save);
    const next = shippedClassWorld().sim;
    next.restore(save);
    expect(next.getState().characterClass).toEqual({ id: 'archer', rarity: 'epic' });
    expect(next.getState().vitals.maxHp).toBe(sim.getState().vitals.maxHp);

    const pending = shippedClassWorld().sim;
    pending.enqueue({ type: 'accept-quest', questId: SPECIAL });
    pending.enqueue({ type: 'complete-quest', questId: SPECIAL });
    pending.enqueue({ type: 'turn-in-quest', questId: SPECIAL });
    run(pending);
    const reload = shippedClassWorld().sim;
    reload.restore(pending.toSave());
    expect(reload.getState().classChoicePending).toBe(true);
    reload.enqueue({ type: 'choose-class', classId: 'mage' });
    run(reload);
    expect(['legendary', 'mythical', 'unique']).toContain(reload.getState().characterClass?.rarity);

    // A hand-edited pending choice without The Calling turned in is dropped.
    const stray = shippedClassWorld().sim;
    stray.restore({ ...shippedClassWorld().sim.toSave(), classChoicePending: true });
    expect(stray.getState().classChoicePending).toBe(false);
  });
});

describe('the one-time Class Change town quest', () => {
  it('counts bandit kills and pays a guaranteed Epic Class Change once', () => {
    const { sim } = shippedClassWorld();
    sim.enqueue({ type: 'set-god-mode', enabled: true });
    sim.enqueue({ type: 'accept-quest', questId: TOWN });
    run(sim);
    for (let kill = 0; kill < 6; kill += 1) {
      sim.enqueue({ type: 'spawn-monster', monsterId: 'bandit' });
      run(sim);
      sim.enqueue({ type: 'kill-all' });
      run(sim);
    }
    expect(questStatus(sim, TOWN)).toBe('ready');
    const goldBefore = sim.getState().gold;
    sim.enqueue({ type: 'turn-in-quest', questId: TOWN });
    run(sim);
    expect(questStatus(sim, TOWN)).toBe('done');
    const stones = sim.getState().items.filter((item) => item.baseId === 'class-change');
    expect(stones).toHaveLength(1);
    expect(stones[0]?.rarity).toBe('epic');
    expect(stones[0]?.slot).toBe('consumable');
    expect(sim.getState().gold).toBe(goldBefore + 20);
  });

  it('can never be repeated: not by accepting, a quest reset, a Class Change, or a reload', () => {
    const { sim } = shippedClassWorld();
    sim.enqueue({ type: 'accept-quest', questId: TOWN });
    sim.enqueue({ type: 'complete-quest', questId: TOWN });
    sim.enqueue({ type: 'turn-in-quest', questId: TOWN });
    run(sim);
    expect(questStatus(sim, TOWN)).toBe('done');
    const count = () =>
      sim.getState().items.filter((item) => item.baseId === 'class-change').length;
    expect(count()).toBe(1);
    for (const command of [
      { type: 'accept-quest', questId: TOWN },
      { type: 'complete-quest', questId: TOWN },
      { type: 'turn-in-quest', questId: TOWN },
      { type: 'abandon-quest', questId: TOWN },
      { type: 'reset-quests' },
    ] as const) {
      sim.enqueue(command);
      run(sim);
      expect(questStatus(sim, TOWN)).toBe('done');
    }
    sim.enqueue({ type: 'set-class', classId: 'warrior', rarity: 'rare' });
    run(sim);
    sim.enqueue({ type: 'use-item', itemId: classChangeIn(sim) ?? '' });
    run(sim);
    expect(questStatus(sim, TOWN)).toBe('done');
    const reload = shippedClassWorld().sim;
    reload.restore(sim.toSave());
    expect(reload.getState().quests.find((quest) => quest.id === TOWN)?.status).toBe('done');
    reload.enqueue({ type: 'accept-quest', questId: TOWN });
    reload.enqueue({ type: 'turn-in-quest', questId: TOWN });
    run(reload);
    expect(reload.getState().items.filter((item) => item.baseId === 'class-change')).toHaveLength(
      0,
    );
    // Only the debug class-quest reset reopens it.
    reload.enqueue({ type: 'reset-class-quests' });
    run(reload);
    expect(reload.getState().quests.find((quest) => quest.id === TOWN)?.status).toBe('available');
  });

  it('waits for a free bag slot instead of dropping the item', () => {
    const { sim, loot } = shippedClassWorld();
    sim.enqueue({ type: 'accept-quest', questId: TOWN });
    sim.enqueue({ type: 'complete-quest', questId: TOWN });
    run(sim);
    for (let index = 0; index < loot.capacity; index += 1) {
      sim.enqueue({ type: 'grant-loot' });
    }
    run(sim);
    expect(sim.bagHasRoom()).toBe(false);
    sim.enqueue({ type: 'turn-in-quest', questId: TOWN });
    run(sim);
    expect(questStatus(sim, TOWN)).toBe('ready');
    expect(notices(sim)).toContain(BAG_FULL_TURN_IN);
  });
});
