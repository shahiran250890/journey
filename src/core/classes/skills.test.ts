import { describe, expect, it } from 'vitest';
import { createBossActor } from '../combat/boss.ts';
import { CombatSession, type CombatSlice } from '../combat/session.ts';
import { actorFromDef, type MonsterActor } from '../combat/types.ts';
import type { RarityId } from '../loot/types.ts';
import { SeededRng } from '../rng.ts';
import type { ZoneMap } from '../world/types.ts';
import { classBonusStats, classDef } from './rules.ts';
import type { ClassId, SkillDef } from './types.ts';
import { run, shippedClassWorld } from './world.fixture.ts';

const { combat, classes, content } = shippedClassWorld();
const BODY = content.world.playerRadius;

const ARENA: ZoneMap = {
  id: 'arena',
  width: 40,
  height: 40,
  tileWidth: 64,
  tileHeight: 32,
  ground: [],
  props: [],
  blockers: [],
  triggers: [],
  spawns: [],
  markers: [],
};
const ZONES = new Map([[ARENA.id, ARENA]]);

function skill(classId: ClassId, index: 0 | 1 | 2): SkillDef {
  return classDef(classes, classId).skills[index];
}

/** A dummy that does not die or fight back: lots of HP, never aggroes. */
function dummy(id: string, x: number, y: number, kind = 'boar'): MonsterActor {
  const def = combat.monsters.find((monster) => monster.id === kind);
  if (!def) throw new Error(`no ${kind}`);
  const actor = actorFromDef(def, id, ARENA.id, { x, y });
  actor.hp = 5000;
  actor.maxHp = 5000;
  actor.defence = 0;
  actor.aggroRadius = 0;
  return actor;
}

function arena(classId: ClassId, rarity: RarityId, monsters: MonsterActor[]) {
  const session = new CombatSession({ ...combat, boss: undefined }, new SeededRng(3));
  const world: CombatSlice = {
    zoneId: ARENA.id,
    player: { x: 20, y: 20 },
    vitals: session.initialVitals(),
    monsters,
    projectiles: [],
    feedback: [],
    swing: null,
    telegraphs: [],
    skillEffects: [],
    skillFx: [],
    aim: null,
  };
  session.setClassStats(world, classBonusStats({ id: classId, rarity }, classes));
  world.vitals.godMode = true;
  session.faceToward(world, 21, 20);
  return { session, world };
}

function use(setup: ReturnType<typeof arena>, which: SkillDef, tick: number): boolean {
  return useResult(setup, which, tick) === 'used';
}

function useResult(setup: ReturnType<typeof arena>, which: SkillDef, tick: number): string {
  return setup.session.useSkill(
    setup.world,
    which,
    tick,
    BODY,
    ARENA.blockers,
    { minX: 0, minY: 0, maxX: ARENA.width, maxY: ARENA.height },
    (next) => {
      setup.world.player = next;
    },
  );
}

function steps(setup: ReturnType<typeof arena>, from: number, count: number): number {
  for (let tick = from; tick < from + count; tick += 1)
    setup.session.step(setup.world, tick, ZONES);
  return from + count;
}

function damage(monster: MonsterActor): number {
  return monster.maxHp - monster.hp;
}

describe('warrior skills', () => {
  it('Cleave hits everything in front and nothing behind, then goes on cooldown', () => {
    const front = dummy('front', 21.2, 20);
    const side = dummy('side', 21, 21);
    const back = dummy('back', 18.6, 20);
    const setup = arena('warrior', 'common', [front, side, back]);
    expect(use(setup, skill('warrior', 0), 10)).toBe(true);
    expect(damage(front)).toBeGreaterThan(0);
    expect(damage(side)).toBeGreaterThan(0);
    expect(damage(back)).toBe(0);
    const cooldown = skill('warrior', 0).tuning.cooldownTicks;
    expect(use(setup, skill('warrior', 0), 10 + cooldown - 1)).toBe(false);
    expect(setup.session.skillCooldownLeft(setup.world, 'cleave', 11)).toBe(cooldown - 1);
    expect(use(setup, skill('warrior', 0), 10 + cooldown)).toBe(true);
  });

  it('Shield Bash stuns: the target stops moving and its windup is cancelled', () => {
    const target = dummy('target', 20.9, 20, 'wolf');
    target.aggroRadius = 20;
    target.windupUntil = 15;
    const setup = arena('warrior', 'common', [target]);
    const tuning = skill('warrior', 1).tuning;
    if (tuning.kind !== 'melee-area' || !tuning.stunTicks) throw new Error('bash needs a stun');
    expect(use(setup, skill('warrior', 1), 10)).toBe(true);
    expect(damage(target)).toBeGreaterThan(0);
    expect(target.stunnedUntil).toBe(10 + tuning.stunTicks);
    expect(target.windupUntil).toBe(0);
    setup.world.player = { x: 25, y: 20 };
    const before = { x: target.x, y: target.y };
    const after = steps(setup, 11, tuning.stunTicks - 2);
    expect({ x: target.x, y: target.y }).toEqual(before);
    steps(setup, after, 6);
    expect(target.x).toBeGreaterThan(before.x);
  });

  it('Whirlwind pulses three times around the player as they move, Legendary+', () => {
    const left = dummy('left', 18.6, 20);
    const right = dummy('right', 21.4, 20);
    const setup = arena('warrior', 'legendary', [left, right]);
    const tuning = skill('warrior', 2).tuning;
    if (tuning.kind !== 'pulses') throw new Error('whirlwind pulses');
    expect(use(setup, skill('warrior', 2), 10)).toBe(true);
    // The first pulse lands at once, on both sides.
    const first = damage(right);
    expect(first).toBeGreaterThan(0);
    expect(damage(left)).toBeGreaterThan(0);
    expect(setup.world.skillEffects).toHaveLength(tuning.pulses - 1);
    // Walk right: later pulses follow the player and miss the left dummy.
    setup.world.player = { x: 22.5, y: 20 };
    const leftAfterFirst = damage(left);
    steps(setup, 11, tuning.intervalTicks * (tuning.pulses - 1));
    expect(damage(right)).toBeGreaterThan(first);
    expect(damage(left)).toBe(leftAfterFirst);
    expect(setup.world.skillEffects).toHaveLength(0);
    const hits = setup.world.feedback.filter(
      (event) => event.kind === 'damage' && event.x === right.x,
    );
    expect(hits.length).toBe(tuning.pulses);
  });
});

describe('archer skills', () => {
  it('Multi-Shot fires five arrows across the spread, each hitting its own target', () => {
    const tuning = skill('archer', 0).tuning;
    if (tuning.kind !== 'fan') throw new Error('multi-shot fans');
    const half = ((tuning.spreadDegrees / 2) * Math.PI) / 180;
    const at = (angle: number) =>
      dummy(`m${angle}`, 20 + Math.cos(angle) * 4, 20 + Math.sin(angle) * 4);
    const targets = [at(-half), at(0), at(half)];
    const setup = arena('archer', 'common', targets);
    expect(use(setup, skill('archer', 0), 10)).toBe(true);
    expect(setup.world.projectiles).toHaveLength(tuning.arrows);
    expect(setup.world.projectiles.every((shot) => shot.skillId === 'multi-shot')).toBe(true);
    const angles = setup.world.projectiles.map((shot) => Math.atan2(shot.vy, shot.vx));
    expect(Math.min(...angles)).toBeCloseTo(-half, 5);
    expect(Math.max(...angles)).toBeCloseTo(half, 5);
    steps(setup, 11, tuning.lifetimeTicks);
    for (const target of targets) expect(damage(target)).toBeGreaterThan(0);
  });

  it('Roll Back dodges backwards with i-frames, then shoots forward', () => {
    const ahead = dummy('ahead', 24, 20);
    const setup = arena('archer', 'common', [ahead]);
    const tuning = skill('archer', 1).tuning;
    if (tuning.kind !== 'roll-shot') throw new Error('roll back');
    expect(use(setup, skill('archer', 1), 10)).toBe(true);
    expect(setup.world.player.x).toBeCloseTo(20 - tuning.distance, 5);
    expect(setup.world.vitals.iframesUntil).toBe(10 + tuning.iframeTicks);
    expect(setup.world.projectiles).toHaveLength(1);
    expect(setup.world.projectiles[0]?.vx).toBeGreaterThan(0);
    steps(setup, 11, tuning.lifetimeTicks);
    expect(damage(ahead)).toBeGreaterThan(0);
  });

  it('Arrow Rain lands at the aim point after its delay, four times, Legendary+', () => {
    const marked = dummy('marked', 25, 20);
    const near = dummy('near', 20.5, 20.5);
    const setup = arena('archer', 'mythical', [marked, near]);
    setup.session.faceToward(setup.world, 25, 20);
    const tuning = skill('archer', 2).tuning;
    if (tuning.kind !== 'pulses') throw new Error('arrow rain pulses');
    expect(use(setup, skill('archer', 2), 10)).toBe(true);
    expect(damage(marked)).toBe(0);
    let tick = steps(setup, 11, tuning.delayTicks - 1);
    expect(damage(marked)).toBe(0);
    tick = steps(setup, tick, 1);
    const once = damage(marked);
    expect(once).toBeGreaterThan(0);
    steps(setup, tick, tuning.intervalTicks * (tuning.pulses - 1));
    expect(damage(marked)).toBeGreaterThan(once);
    expect(damage(near)).toBe(0);
  });

  it('Arrow Rain aimed past its range lands at the range limit', () => {
    const setup = arena('archer', 'legendary', []);
    setup.session.faceToward(setup.world, 39, 20);
    const tuning = skill('archer', 2).tuning;
    if (tuning.kind !== 'pulses') throw new Error('arrow rain pulses');
    use(setup, skill('archer', 2), 10);
    expect(setup.world.skillEffects[0]?.x).toBeCloseTo(20 + tuning.range, 5);
  });
});

describe('mage skills', () => {
  it('Fireball bursts on the first target and splashes its neighbour', () => {
    const first = dummy('first', 24, 20);
    const beside = dummy('beside', 24.4, 21);
    const far = dummy('far', 24, 23.5);
    const setup = arena('mage', 'common', [first, beside, far]);
    expect(use(setup, skill('mage', 0), 10)).toBe(true);
    expect(setup.world.projectiles[0]?.skillId).toBe('fireball');
    steps(setup, 11, 30);
    expect(damage(first)).toBeGreaterThan(0);
    expect(damage(beside)).toBeGreaterThan(0);
    expect(damage(far)).toBe(0);
  });

  it('Frost Nova damages and slows everything around the player', () => {
    const tuning = skill('mage', 1).tuning;
    if (tuning.kind !== 'nova') throw new Error('frost nova');
    const slowed = dummy('slowed', 21.5, 20, 'wolf');
    const outside = dummy('outside', 20, 20 + tuning.radius + 1.5, 'wolf');
    const setup = arena('mage', 'common', [slowed, outside]);
    expect(use(setup, skill('mage', 1), 10)).toBe(true);
    expect(damage(slowed)).toBeGreaterThan(0);
    expect(damage(outside)).toBe(0);
    expect(slowed.slowUntil).toBe(10 + tuning.slowTicks);
    expect(slowed.slowFactor).toBe(tuning.slowFactor);
    expect(outside.slowUntil ?? 0).toBe(0);
    // Both chase a player far away; the slowed one covers less ground.
    for (const wolf of [slowed, outside]) wolf.aggroRadius = 50;
    setup.world.player = { x: 5, y: 20 };
    const start = [slowed.x, outside.y];
    steps(setup, 11, 10);
    const slowedMoved = Math.abs(slowed.x - (start[0] ?? 0));
    const freeMoved = Math.hypot(outside.x - 20, outside.y - (start[1] ?? 0));
    expect(slowedMoved).toBeLessThan(freeMoved * 0.7);
  });

  it('Meteor lands a heavy hit at the aim point after its long delay, Legendary+', () => {
    const tuning = skill('mage', 2).tuning;
    if (tuning.kind !== 'pulses') throw new Error('meteor pulses');
    const marked = dummy('marked', 26, 20);
    const setup = arena('mage', 'unique', [marked]);
    setup.session.faceToward(setup.world, 26, 20);
    expect(use(setup, skill('mage', 2), 10)).toBe(true);
    const tick = steps(setup, 11, tuning.delayTicks - 1);
    expect(damage(marked)).toBe(0);
    steps(setup, tick, 1);
    expect(damage(marked)).toBeGreaterThanOrEqual(tuning.baseDamage);
  });
});

describe('skills and the boss', () => {
  it('Shield Bash stuns the boss for half as long', () => {
    if (!combat.boss) throw new Error('no boss');
    const boss = createBossActor(combat.boss);
    boss.zoneId = ARENA.id;
    boss.x = 21.2;
    boss.y = 20;
    const session = new CombatSession(combat, new SeededRng(3));
    const world: CombatSlice = {
      zoneId: ARENA.id,
      player: { x: 20, y: 20 },
      vitals: session.initialVitals(),
      monsters: [boss],
      projectiles: [],
      feedback: [],
      swing: null,
      telegraphs: [],
      skillEffects: [],
      skillFx: [],
      aim: null,
    };
    session.faceToward(world, 21, 20);
    const bash = skill('warrior', 1);
    const tuning = bash.tuning;
    if (tuning.kind !== 'melee-area' || !tuning.stunTicks) throw new Error('bash');
    session.useSkill(world, bash, 10, BODY, [], undefined, () => undefined);
    expect(boss.boss?.stunnedUntil).toBe(
      10 + Math.round(tuning.stunTicks * content.classes.tuning.bossStatusMultiplier),
    );
  });
});

describe('skills in the simulation', () => {
  it('Q, F and R map to the three slots; R needs Legendary or the debug unlock', () => {
    const { sim } = shippedClassWorld();
    sim.enqueue({ type: 'set-class', classId: 'warrior', rarity: 'epic' });
    run(sim);
    expect(sim.skillView().map((slot) => [slot.skill.id, slot.unlocked])).toEqual([
      ['cleave', true],
      ['shield-bash', true],
      ['whirlwind', false],
    ]);
    sim.enqueue({ type: 'use-skill', slot: 2 });
    run(sim);
    expect(sim.getState().lastSkill).toBeNull();
    expect(sim.getState().notices.map((notice) => notice.text)).toContain(
      'Whirlwind needs a Legendary or higher class',
    );
    sim.enqueue({ type: 'set-extra-skill-unlock', enabled: true });
    sim.enqueue({ type: 'use-skill', slot: 2 });
    run(sim);
    expect(sim.getState().lastSkill?.skillId).toBe('whirlwind');
    expect(sim.skillView()[2]?.cooldownLeft).toBeGreaterThan(0);
    // A level-1 Warrior (INT 10) has 40 mana: Whirlwind's 30 leaves too little for Cleave's 12.
    sim.enqueue({ type: 'use-skill', slot: 0 });
    run(sim, 1);
    expect(sim.getState().lastSkill?.skillId).toBe('whirlwind');
    expect(sim.getState().notices.map((notice) => notice.text)).toContain(
      'Not enough mana: Cleave needs 12 (you have 10)',
    );
    sim.enqueue({ type: 'refill-mana' });
    sim.enqueue({ type: 'use-skill', slot: 0 });
    run(sim, 1);
    expect(sim.getState().lastSkill?.skillId).toBe('cleave');
  });

  it('does nothing while classless or dead, and rejects a bad slot', () => {
    const { sim } = shippedClassWorld();
    sim.enqueue({ type: 'use-skill', slot: 0 });
    run(sim);
    expect(sim.getState().lastSkill).toBeNull();
    sim.enqueue({ type: 'set-class', classId: 'mage', rarity: 'rare' });
    sim.enqueue({ type: 'set-hp', hp: 0 });
    sim.enqueue({ type: 'use-skill', slot: 0 });
    run(sim);
    expect(sim.getState().lastSkill).toBeNull();
    expect(() => sim.enqueue({ type: 'use-skill', slot: 3 as 0 })).toThrow();
  });

  it('is deterministic: the same seed and commands give the same world', () => {
    const play = () => {
      const { sim } = shippedClassWorld(21);
      sim.enqueue({ type: 'set-class', classId: 'archer', rarity: 'unique' });
      sim.enqueue({ type: 'teleport', zoneId: 'overworld', spawnId: 'default' });
      run(sim, 2);
      for (let round = 0; round < 6; round += 1) {
        sim.enqueue({ type: 'aim', x: 30 + round, y: 20 });
        sim.enqueue({ type: 'use-skill', slot: (round % 3) as 0 | 1 | 2 });
        run(sim, 25);
      }
      return sim.getState();
    };
    expect(play()).toEqual(play());
  });
});
