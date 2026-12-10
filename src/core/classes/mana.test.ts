import { describe, expect, it } from 'vitest';
import { maxManaFor, manaRegenPerTick } from '../combat/types.ts';
import { run, shippedClassWorld } from './world.fixture.ts';

/** M6 QA: mana from INT, as the spec's "INT: Magic damage and mana" asks. */
describe('mana', () => {
  const { content, classes: classRules } = shippedClassWorld();
  const rules = content.combat.player.mana;
  const perTick = {
    base: rules.base,
    perInt: rules.perInt,
    regenPerTick: rules.regenPerSecond / content.progression.tickHz,
    regenPerIntPerTick: rules.regenPerIntPerSecond / content.progression.tickHz,
  };

  it('ships proposed numbers: max mana and regen grow with INT', () => {
    expect(rules.status).toBe('proposed');
    expect(maxManaFor(perTick, 10)).toBe(rules.base + 10 * rules.perInt);
    expect(maxManaFor(perTick, 28)).toBeGreaterThan(maxManaFor(perTick, 10));
    expect(manaRegenPerTick(perTick, 28)).toBeGreaterThan(manaRegenPerTick(perTick, 10));
    for (const classDef of classRules.classes) {
      for (const skill of classDef.skills) expect(skill.tuning.manaCost).toBeGreaterThan(0);
    }
  });

  it('starts full, follows INT from level and allocated points', () => {
    const { sim } = shippedClassWorld();
    run(sim);
    const start = sim.getState().vitals;
    expect(start.maxMana).toBe(rules.base + 10 * rules.perInt);
    expect(start.mana).toBe(start.maxMana);
    sim.enqueue({ type: 'set-level', level: 2 });
    run(sim);
    const levelled = sim.getState().vitals.maxMana;
    expect(levelled).toBe(rules.base + 12 * rules.perInt);
    sim.enqueue({ type: 'allocate', points: { STR: 0, AGI: 0, INT: 5, VIT: 0, DEX: 0, LUK: 0 } });
    run(sim);
    expect(sim.getState().vitals.maxMana).toBe(levelled + 5 * rules.perInt);
  });

  it('spends the skill cost, regenerates over time, and leaves basic attacks free', () => {
    const { sim, classes } = shippedClassWorld();
    // Classless: basic attacks never touch mana.
    for (let index = 0; index < 40; index += 1) {
      sim.enqueue({ type: 'attack', style: 'magic' });
      run(sim);
    }
    expect(sim.getState().vitals.mana).toBe(sim.getState().vitals.maxMana);
    sim.enqueue({ type: 'set-class', classId: 'mage', rarity: 'common' });
    run(sim);
    const fireball = classes.classes.find((def) => def.id === 'mage')?.skills[0];
    if (!fireball) throw new Error('no fireball');
    const before = sim.getState().vitals.mana;
    sim.enqueue({ type: 'use-skill', slot: 0 });
    run(sim);
    expect(sim.getState().lastSkill?.skillId).toBe(fireball.id);
    const after = sim.getState().vitals.mana;
    // The cost is spent; at most one tick of regen is back.
    expect(before - after).toBeGreaterThan(fireball.tuning.manaCost - 1);
    expect(before - after).toBeLessThanOrEqual(fireball.tuning.manaCost);
    run(sim, content.progression.tickHz * 3);
    expect(sim.getState().vitals.mana).toBeGreaterThan(after + 2);
    expect(sim.getState().vitals.mana).toBeLessThanOrEqual(sim.getState().vitals.maxMana);
  });

  it('refuses a skill without enough mana, with one clear notice, then refill-mana fixes it', () => {
    const { sim } = shippedClassWorld();
    sim.enqueue({ type: 'set-class', classId: 'mage', rarity: 'legendary' });
    run(sim);
    // Meteor (40) empties a level-1 bar of 40 + class INT bonus far enough.
    sim.enqueue({ type: 'use-skill', slot: 2 });
    run(sim);
    expect(sim.getState().lastSkill?.skillId).toBe('meteor');
    for (let index = 0; index < 5; index += 1) {
      sim.enqueue({ type: 'use-skill', slot: 2 });
      run(sim);
    }
    const refusals = sim
      .getState()
      .notices.filter((notice) => notice.text.startsWith('Not enough mana'));
    // Cooldown comes first for Meteor; Fireball shows the mana refusal.
    sim.enqueue({ type: 'use-skill', slot: 0 });
    run(sim);
    sim.enqueue({ type: 'use-skill', slot: 0 });
    run(sim);
    const state = sim.getState();
    expect(state.vitals.mana).toBeLessThan(14);
    const texts = state.notices.filter((notice) => notice.text.startsWith('Not enough mana'));
    expect(texts.length).toBe(refusals.length + 1);
    expect(texts.at(-1)?.text).toMatch(/^Not enough mana: Fireball needs 14 \(you have \d+\)$/);
    expect(state.skillRefused?.skillId).toBe('fireball');
    sim.enqueue({ type: 'refill-mana' });
    run(sim);
    expect(sim.getState().vitals.mana).toBe(sim.getState().vitals.maxMana);
  });

  it('limits the "Not enough mana" notice to once a second for each skill, even when Q and F alternate', () => {
    const { sim, classes } = shippedClassWorld();
    sim.enqueue({ type: 'set-class', classId: 'warrior', rarity: 'common' });
    run(sim);
    // Empty the bar without arming cooldowns (they are checked before mana):
    // load a save whose mana is 0. Regen is only ~7 over the next 5 s.
    const save = sim.toSave();
    sim.restore({ ...save, mana: 0, skillCooldowns: {} });
    run(sim);
    expect(sim.getState().vitals.mana).toBeLessThan(2);
    const seen = new Set<number>();
    const perSkill = new Map<string, number>();
    const sample = () => {
      for (const notice of sim.getState().notices) {
        if (!notice.text.startsWith('Not enough mana') || seen.has(notice.id)) continue;
        seen.add(notice.id);
        const skill = notice.text.includes('Cleave') ? 'cleave' : 'shield-bash';
        perSkill.set(skill, (perSkill.get(skill) ?? 0) + 1);
      }
    };
    // Q and F held for 5 s (100 ticks), alternating every tick.
    for (let tick = 0; tick < 100; tick += 1) {
      sim.enqueue({ type: 'use-skill', slot: (tick % 2) as 0 | 1 });
      run(sim);
      sample();
    }
    expect(perSkill.get('cleave') ?? 0).toBeGreaterThan(0);
    expect(perSkill.get('shield-bash') ?? 0).toBeGreaterThan(0);
    // 5 s at one per second per skill: at most 6 each (the window edges).
    expect(perSkill.get('cleave') ?? 0).toBeLessThanOrEqual(6);
    expect(perSkill.get('shield-bash') ?? 0).toBeLessThanOrEqual(6);
  });

  it('keeps cooldowns through death and refills mana on respawn', () => {
    const { sim } = shippedClassWorld();
    sim.enqueue({ type: 'set-class', classId: 'warrior', rarity: 'common' });
    run(sim);
    sim.enqueue({ type: 'use-skill', slot: 1 });
    run(sim);
    const readyAt = sim.getState().vitals.skillReadyAt['shield-bash'];
    expect(readyAt).toBeGreaterThan(sim.getState().tick);
    sim.enqueue({ type: 'set-hp', hp: 0 });
    run(sim, 2);
    expect(sim.getState().vitals.alive).toBe(false);
    sim.enqueue({ type: 'respawn' });
    run(sim);
    expect(sim.getState().vitals.alive).toBe(true);
    expect(sim.getState().vitals.skillReadyAt['shield-bash']).toBe(readyAt);
    expect(sim.getState().vitals.mana).toBe(sim.getState().vitals.maxMana);
    sim.enqueue({ type: 'use-skill', slot: 1 });
    run(sim);
    expect(sim.getState().notices.at(-1)?.text).not.toMatch(/Not enough mana/);
    expect(sim.getState().vitals.skillReadyAt['shield-bash']).toBe(readyAt);
  });

  it('saves mana and remaining cooldowns, and a reload keeps both', () => {
    const { sim } = shippedClassWorld();
    sim.enqueue({ type: 'set-class', classId: 'archer', rarity: 'common' });
    run(sim);
    sim.enqueue({ type: 'use-skill', slot: 0 });
    run(sim, 3);
    const state = sim.getState();
    const left = (state.vitals.skillReadyAt['multi-shot'] ?? 0) - state.tick;
    expect(left).toBeGreaterThan(0);
    const save = sim.toSave();
    expect(save.revision).toBe(8);
    expect(save.mana).toBe(state.vitals.mana);
    expect(save.mana).toBeLessThan(state.vitals.maxMana);
    expect(save.skillCooldowns['multi-shot']).toBe(left);

    const reloaded = shippedClassWorld().sim;
    reloaded.restore(save);
    run(reloaded);
    const after = reloaded.getState();
    expect(after.vitals.mana).toBeGreaterThanOrEqual(save.mana);
    expect(after.vitals.mana).toBeLessThan(after.vitals.maxMana);
    const leftAfter = (after.vitals.skillReadyAt['multi-shot'] ?? 0) - after.tick;
    expect(leftAfter).toBeGreaterThan(left - 3);
    expect(leftAfter).toBeLessThanOrEqual(left);
    reloaded.enqueue({ type: 'use-skill', slot: 0 });
    run(reloaded);
    expect(reloaded.getState().lastSkill).toBeNull();
  });
});
