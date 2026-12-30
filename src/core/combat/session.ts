import { monsterForZone } from '../hiddenDungeon.ts';
import { emptyGearMods } from '../loot/roll.ts';
import type { GearMods } from '../loot/types.ts';
import { SeededRng } from '../rng.ts';
import { circleHitsAny, resolveCircleMove } from '../world/collision.ts';
import type { Aabb, Shape, Vec, ZoneMap } from '../world/types.ts';
import { nextMonsterAi } from './ai.ts';
import { freshBossState, resetBoss, setBossPhase, stepBoss } from './boss.ts';
import { armCooldown, cooldownReady } from './cooldown.ts';
import { critChanceFor, defenceFor, healOnKill, maxHpFor, mitigate, rollStrike } from './damage.ts';
import { steerTowards } from './steer.ts';
import {
  actorFromDef,
  type BossDef,
  type CombatFeedback,
  type CombatOptions,
  type MonsterActor,
  type ProjectileActor,
  type SkillEffect,
  type SkillFx,
  type SwingState,
  type Telegraph,
  type Vitals,
  bossDamageForLevel,
  bossHpForLevel,
  manaRegenPerTick,
  maxManaFor,
} from './types.ts';
import { STAT_IDS, type Stats } from '../progression.ts';
import type { SkillDef } from '../classes/types.ts';

export interface CombatSlice {
  zoneId: string;
  player: Vec;
  vitals: Vitals;
  monsters: MonsterActor[];
  projectiles: ProjectileActor[];
  feedback: CombatFeedback[];
  swing: SwingState | null;
  telegraphs: Telegraph[];
  skillEffects: SkillEffect[];
  skillFx: SkillFx[];
  /** The last point the player aimed at (Arrow Rain and Meteor land there). */
  aim: Vec | null;
}

const SPAWN_GAP = 0.04;

/** Player attacks, monster AI, and projectiles. The simulation owns when this runs. */
/** What happened when a skill was tried. */
export type SkillUse = 'used' | 'dead' | 'cooldown' | 'mana';

export class CombatSession {
  private readonly options: CombatOptions;
  private readonly rng: SeededRng;
  private stats: CombatOptions['stats'];
  private gear: GearMods = emptyGearMods();
  private classStats: Stats = { STR: 0, AGI: 0, INT: 0, VIT: 0, DEX: 0, LUK: 0 };
  /** M9: the best owned mount's stat bonus (always on once owned). */
  private mountStats: Stats = { STR: 0, AGI: 0, INT: 0, VIT: 0, DEX: 0, LUK: 0 };
  /** M9: Cave Warden multipliers for the best owned mount grade. */
  private mountBossScale = { hp: 1, damage: 1 };
  /** The mount scaling the current boss HP and damage use: locked once a fight starts. */
  private bossFightMountScale = { hp: 1, damage: 1 };
  private playerLevel = 1;
  /** The level the boss's HP and damage are scaled to: locked once a fight starts. */
  private bossFightLevel = 1;
  private skillSerial = 0;
  private shotSerial = 0;
  private feedbackSerial = 0;
  private debugSerial = 0;
  private gearHealPeriodStart = Number.NEGATIVE_INFINITY;
  private gearHealUsed = 0;
  private telegraphSerial = 0;

  constructor(options: CombatOptions, rng: SeededRng) {
    this.options = options;
    this.rng = rng;
    this.stats = { ...options.stats };
  }

  /** Recalculates max HP from VIT, including gear. Level-up refills; spending a point does not. */
  applyStats(world: CombatSlice, stats: CombatOptions['stats'], refill: boolean): void {
    this.stats = { ...stats };
    this.recomputeHp(world, refill);
  }

  /** Worn gear and the equipped artifact. Does not refill HP. */
  setGear(world: CombatSlice, gear: GearMods): void {
    this.gear = {
      stats: { ...gear.stats },
      critChanceBonus: gear.critChanceBonus,
      critMultiplierBonus: gear.critMultiplierBonus,
      lifesteal: gear.lifesteal,
      healOnKillBonus: gear.healOnKillBonus,
      moveSpeedMultiplier: gear.moveSpeedMultiplier,
    };
    this.recomputeHp(world, false);
  }

  private recomputeHp(world: CombatSlice, refill: boolean): void {
    const rules = this.options.rules;
    const stats = this.combatStats();
    world.vitals.maxHp = maxHpFor(rules.maxHpBase, rules.maxHpPerVit, stats.VIT);
    world.vitals.maxMana = this.options.mana ? maxManaFor(this.options.mana, stats.INT) : 0;
    world.vitals.mana = refill
      ? world.vitals.maxMana
      : Math.min(world.vitals.mana, world.vitals.maxMana);
    if (!world.vitals.alive) return;
    world.vitals.hp = refill ? world.vitals.maxHp : Math.min(world.vitals.hp, world.vitals.maxHp);
  }

  /** Mana regenerates every tick while alive, faster with more INT. */
  private regenMana(world: CombatSlice): void {
    const rules = this.options.mana;
    const vitals = world.vitals;
    if (!rules || !vitals.alive || vitals.mana >= vitals.maxMana) return;
    const next = vitals.mana + manaRegenPerTick(rules, this.combatStats().INT);
    // Rounded to 1/1000 so saves and replays stay exact.
    vitals.mana = Math.min(vitals.maxMana, Math.round(next * 1000) / 1000);
  }

  /** Debug: fill the mana bar. */
  refillMana(world: CombatSlice): void {
    world.vitals.mana = world.vitals.maxMana;
  }

  /** Restores saved mana (clamped to the current maximum). */
  setMana(world: CombatSlice, mana: number): void {
    world.vitals.mana = Math.min(world.vitals.maxMana, Math.max(0, mana));
  }

  /** The class base-stat bonus. Max HP follows VIT; HP is not refilled. */
  setClassStats(world: CombatSlice, stats: Stats): void {
    this.classStats = { ...stats };
    this.recomputeHp(world, false);
  }

  /** M9: the best owned mount's stat bonus. Max HP follows VIT; HP is not refilled. */
  setMountStats(world: CombatSlice, stats: Stats): void {
    this.mountStats = { ...stats };
    this.recomputeHp(world, false);
  }

  /** M9: Cave Warden scaling for the best owned mount grade (1 = no mount). */
  setMountBossScale(scale: { hp: number; damage: number }): void {
    this.mountBossScale = { hp: scale.hp, damage: scale.damage };
  }

  /** Character stats plus gear plus the class and mount bonuses: what combat reads. */
  combatStats(): Stats {
    const stats = { ...this.stats };
    for (const id of STAT_IDS) {
      stats[id] += this.gear.stats[id] + this.classStats[id] + this.mountStats[id];
    }
    return stats;
  }

  /** The player's level: the boss scales its HP and damage to it between fights. */
  setPlayerLevel(level: number): void {
    this.playerLevel = Math.max(1, Math.floor(level));
  }

  noteLevelUp(world: CombatSlice, level: number, tick: number): void {
    this.pushFeedback(world, tick, world.player, 'level-up', level, false);
  }

  initialVitals(): Vitals {
    const rules = this.options.rules;
    const maxHp = maxHpFor(rules.maxHpBase, rules.maxHpPerVit, this.stats.VIT);
    const maxMana = this.options.mana ? maxManaFor(this.options.mana, this.stats.INT) : 0;
    const diagonal = Math.SQRT1_2;
    return {
      hp: maxHp,
      maxHp,
      alive: true,
      godMode: false,
      xp: 0,
      style: 'melee',
      facingX: diagonal,
      facingY: diagonal,
      iframesUntil: 0,
      hurtUntil: 0,
      cooldownUntil: { melee: 0, magic: 0, ranged: 0, dodge: 0 },
      skillReadyAt: {},
      mana: maxMana,
      maxMana,
    };
  }

  knownMonster(id: string): void {
    if (!this.options.monsters.some((monster) => monster.id === id)) {
      throw new Error(`unknown monster ${id}`);
    }
  }

  faceToward(world: CombatSlice, x: number, y: number): void {
    const dx = x - world.player.x;
    const dy = y - world.player.y;
    const length = Math.hypot(dx, dy);
    if (length < 1e-6) return;
    world.vitals.facingX = dx / length;
    world.vitals.facingY = dy / length;
    world.aim = { x, y };
  }

  setGodMode(world: CombatSlice, enabled: boolean): void {
    world.vitals.godMode = enabled;
  }

  setHp(world: CombatSlice, hp: number): void {
    if (!world.vitals.alive) return;
    const clamped = Math.min(world.vitals.maxHp, Math.max(0, hp));
    world.vitals.hp = clamped;
    if (clamped <= 0) {
      world.vitals.alive = false;
      world.vitals.hp = 0;
    }
  }

  revivePlayer(world: CombatSlice): void {
    world.vitals.alive = true;
    world.vitals.hp = world.vitals.maxHp;
    world.vitals.iframesUntil = 0;
    world.vitals.hurtUntil = 0;
    world.vitals.cooldownUntil = { melee: 0, magic: 0, ranged: 0, dodge: 0 };
    // Skill cooldowns run on through death: respawning must not reset them.
    world.vitals.mana = world.vitals.maxMana;
    this.clearTransient(world);
  }

  clearTransient(world: CombatSlice): void {
    world.projectiles = [];
    world.swing = null;
    world.telegraphs = [];
    world.skillEffects = [];
    world.skillFx = [];
  }

  /** The live boss actor, alive or not, or null when no boss is configured. */
  bossActor(world: CombatSlice): MonsterActor | null {
    const def = this.options.boss;
    if (!def) return null;
    return world.monsters.find((monster) => monster.id === def.id) ?? null;
  }

  bossDef(): BossDef | undefined {
    return this.options.boss;
  }

  /** Ticks until a dead boss may return (at least 1 while dead), or 0 when it is alive. */
  bossRespawnRemaining(world: CombatSlice, tick: number): number {
    const boss = this.bossActor(world);
    if (!boss || boss.alive) return 0;
    return Math.max(1, boss.respawnAt - tick);
  }

  /**
   * Loads the boss from a save: dead with this many ticks left on its timer,
   * or (0) alive, fresh, and idle at home.
   */
  restoreBoss(world: CombatSlice, remainingTicks: number, tick: number): void {
    const boss = this.bossActor(world);
    if (!boss) return;
    world.telegraphs = resetBoss(boss, world.telegraphs);
    boss.hurtUntil = 0;
    if (remainingTicks > 0) {
      boss.alive = false;
      boss.hp = 0;
      boss.respawnAt = tick + Math.min(remainingTicks, boss.respawnTicks);
      return;
    }
    boss.alive = true;
    boss.respawnAt = 0;
  }

  /** Debug: force the boss into phase 1 (full HP) or phase 2. */
  setBossPhase(world: CombatSlice, phase: 1 | 2, tick: number): void {
    const def = this.options.boss;
    const boss = this.bossActor(world);
    if (!def || !boss) return;
    setBossPhase(boss, def, phase, tick);
  }

  /** Debug: set the boss's HP, clamped to 1..max. Use killBoss to finish it. */
  setBossHp(world: CombatSlice, hp: number): void {
    const boss = this.bossActor(world);
    if (!boss || !boss.alive) return;
    boss.hp = Math.min(boss.maxHp, Math.max(1, Math.round(hp)));
  }

  /** Debug: kill the boss wherever the player is. XP, loot, and quest credit apply. */
  killBoss(world: CombatSlice, tick: number): void {
    const boss = this.bossActor(world);
    if (!boss || !boss.alive) return;
    this.hurtMonster(world, boss, boss.hp, tick, false);
  }

  killAll(world: CombatSlice, tick: number): void {
    for (const monster of world.monsters) {
      if (!monster.alive || monster.zoneId !== world.zoneId) continue;
      this.hurtMonster(world, monster, monster.hp, tick, false);
    }
  }

  spawnDebug(world: CombatSlice, monsterId: string): void {
    const base = this.options.monsters.find((monster) => monster.id === monsterId);
    const def = base ? monsterForZone(base, this.options.zoneScaling?.[world.zoneId]) : undefined;
    if (!def) throw new Error(`unknown monster ${monsterId}`);
    this.debugSerial += 1;
    const angle = this.debugSerial * 2.399963;
    const distance = 0.7;
    const point = {
      x: world.player.x + Math.cos(angle) * distance,
      y: world.player.y + Math.sin(angle) * distance,
    };
    world.monsters.push(
      actorFromDef(def, `debug-${def.id}-${this.debugSerial}`, world.zoneId, point),
    );
  }

  playerDodge(
    world: CombatSlice,
    tick: number,
    bodyRadius: number,
    blockers: readonly Shape[],
    bounds: Aabb | undefined,
  ): Vec | null {
    const vitals = world.vitals;
    if (!vitals.alive || !cooldownReady(vitals.cooldownUntil.dodge, tick)) return null;
    const dodge = this.options.rules.attacks.dodge;
    vitals.cooldownUntil.dodge = armCooldown(tick, dodge.cooldownTicks);
    vitals.iframesUntil = tick + dodge.iframeTicks;
    const delta = { x: vitals.facingX * dodge.distance, y: vitals.facingY * dodge.distance };
    const next = bounds
      ? resolveCircleMove(world.player, delta, bodyRadius, blockers, bounds)
      : { x: world.player.x + delta.x, y: world.player.y + delta.y };
    world.swing = {
      kind: 'dodge',
      x: next.x,
      y: next.y,
      radius: bodyRadius,
      untilTick: tick + this.options.rules.hurtFlashTicks,
    };
    return next;
  }

  playerAttack(
    world: CombatSlice,
    style: 'melee' | 'magic' | 'ranged',
    tick: number,
    bodyRadius: number,
    blockers: readonly Shape[],
  ): void {
    const vitals = world.vitals;
    if (!vitals.alive || !cooldownReady(vitals.cooldownUntil[style], tick)) return;
    const rules = this.options.rules;
    const attack = rules.attacks[style];
    vitals.style = style;
    vitals.cooldownUntil[style] = armCooldown(tick, attack.cooldownTicks);
    const strike = this.strike(attack);
    if (style === 'melee') {
      const melee = rules.attacks.melee;
      const origin = {
        x: world.player.x + vitals.facingX * melee.reach,
        y: world.player.y + vitals.facingY * melee.reach,
      };
      world.swing = {
        kind: 'melee',
        x: origin.x,
        y: origin.y,
        radius: melee.radius,
        untilTick: tick + rules.hurtFlashTicks,
      };
      const targets = world.monsters
        .filter(
          (monster) =>
            monster.alive &&
            monster.zoneId === world.zoneId &&
            Math.hypot(monster.x - origin.x, monster.y - origin.y) <=
              melee.radius + monster.bodyRadius,
        )
        .sort((a, b) => a.id.localeCompare(b.id));
      for (const target of targets) {
        this.hurtMonster(
          world,
          target,
          mitigate(strike.scaled, target.defence, rules.minDamage),
          tick,
          strike.crit,
        );
      }
      return;
    }
    const bolt = style === 'magic' ? rules.attacks.magic : rules.attacks.ranged;
    const spawnDistance = bodyRadius + bolt.radius + SPAWN_GAP;
    const x = world.player.x + vitals.facingX * spawnDistance;
    const y = world.player.y + vitals.facingY * spawnDistance;
    world.swing = {
      kind: style,
      x,
      y,
      radius: bolt.radius,
      untilTick: tick + rules.hurtFlashTicks,
    };
    if (circleHitsAny({ x, y }, bolt.radius, blockers)) return;
    this.shotSerial += 1;
    world.projectiles.push({
      id: `shot-${this.shotSerial}`,
      zoneId: world.zoneId,
      style,
      x,
      y,
      vx: vitals.facingX * bolt.speedPerTick,
      vy: vitals.facingY * bolt.speedPerTick,
      radius: bolt.radius,
      scaled: strike.scaled,
      crit: strike.crit,
      splashRadius: bolt.splashRadius,
      range: bolt.range,
      ttl: bolt.lifetimeTicks,
      originX: x,
      originY: y,
    });
  }

  private strike(numbers: { baseDamage: number; stat: keyof Stats; statScale: number }): {
    scaled: number;
    crit: boolean;
  } {
    const rules = this.options.rules;
    const stats = this.combatStats();
    const critChance = Math.min(
      1,
      critChanceFor(rules.critChancePerLuk, stats.LUK) + this.gear.critChanceBonus,
    );
    return rollStrike({
      baseDamage: numbers.baseDamage,
      statValue: stats[numbers.stat],
      statScale: numbers.statScale,
      critChance,
      critMultiplier: rules.critMultiplier + this.gear.critMultiplierBonus,
      roll: this.rng.next(),
    });
  }

  /** Ticks until a skill is ready again (0 when ready). */
  skillCooldownLeft(world: CombatSlice, skillId: string, tick: number): number {
    return Math.max(0, (world.vitals.skillReadyAt[skillId] ?? 0) - tick);
  }

  clearSkillCooldowns(world: CombatSlice): void {
    world.vitals.skillReadyAt = {};
  }

  /**
   * Uses a class skill. Returns why not (and spends nothing) while dead, on
   * cooldown, or short of mana. Roll Back returns the player's new position through `move`.
   */
  useSkill(
    world: CombatSlice,
    skill: SkillDef,
    tick: number,
    bodyRadius: number,
    blockers: readonly Shape[],
    bounds: Aabb | undefined,
    move: (next: Vec) => void,
  ): SkillUse {
    const vitals = world.vitals;
    if (!vitals.alive) return 'dead';
    const tuning = skill.tuning;
    if (!cooldownReady(vitals.skillReadyAt[skill.id] ?? 0, tick)) return 'cooldown';
    const cost = this.options.mana ? tuning.manaCost : 0;
    if (vitals.mana + 1e-9 < cost) return 'mana';
    vitals.mana = Math.max(0, Math.round((vitals.mana - cost) * 1000) / 1000);
    vitals.skillReadyAt[skill.id] = armCooldown(tick, tuning.cooldownTicks);
    const strike = this.strike(tuning);
    const flash = this.options.rules.hurtFlashTicks;
    const facing = { x: vitals.facingX, y: vitals.facingY };
    switch (tuning.kind) {
      case 'melee-area': {
        const origin = {
          x: world.player.x + facing.x * tuning.reach,
          y: world.player.y + facing.y * tuning.reach,
        };
        this.pushSkillFx(world, skill.id, origin, tuning.radius, tick, tick + flash + 2);
        for (const target of this.monstersIn(world, world.zoneId, origin, tuning.radius)) {
          if (tuning.stunTicks) this.applyStatus(target, tick, { stunTicks: tuning.stunTicks });
          this.hurtMonster(
            world,
            target,
            mitigate(strike.scaled, target.defence, this.options.rules.minDamage),
            tick,
            strike.crit,
          );
        }
        return 'used';
      }
      case 'nova': {
        this.pushSkillFx(world, skill.id, world.player, tuning.radius, tick, tick + flash + 4);
        for (const target of this.monstersIn(world, world.zoneId, world.player, tuning.radius)) {
          this.applyStatus(target, tick, {
            slowTicks: tuning.slowTicks,
            slowFactor: tuning.slowFactor,
          });
          this.hurtMonster(
            world,
            target,
            mitigate(strike.scaled, target.defence, this.options.rules.minDamage),
            tick,
            strike.crit,
          );
        }
        return 'used';
      }
      case 'pulses': {
        const center = tuning.followPlayer
          ? { ...world.player }
          : this.aimPoint(world, tuning.range);
        const last = tick + tuning.delayTicks + (tuning.pulses - 1) * tuning.intervalTicks;
        this.pushSkillFx(world, skill.id, center, tuning.radius, tick, last + flash);
        for (let index = 0; index < tuning.pulses; index += 1) {
          this.skillSerial += 1;
          world.skillEffects.push({
            id: `skill-${this.skillSerial}`,
            skillId: skill.id,
            zoneId: world.zoneId,
            x: center.x,
            y: center.y,
            radius: tuning.radius,
            followPlayer: tuning.followPlayer,
            landTick: tick + tuning.delayTicks + index * tuning.intervalTicks,
            scaled: strike.scaled,
            crit: strike.crit,
          });
        }
        // A zero delay lands its first pulse on the tick it is used.
        this.stepSkillEffects(world, tick);
        return 'used';
      }
      case 'fan': {
        const base = Math.atan2(facing.y, facing.x);
        const spread = (tuning.spreadDegrees * Math.PI) / 180;
        for (let index = 0; index < tuning.arrows; index += 1) {
          const angle = base - spread / 2 + (spread * index) / (tuning.arrows - 1);
          this.fireSkillShot(
            world,
            skill.id,
            'ranged',
            { x: Math.cos(angle), y: Math.sin(angle) },
            {
              ...tuning,
              splashRadius: 0,
            },
            strike,
            bodyRadius,
            blockers,
          );
        }
        world.swing = {
          kind: 'ranged',
          x: world.player.x,
          y: world.player.y,
          radius: 0.3,
          untilTick: tick + flash,
        };
        return 'used';
      }
      case 'roll-shot': {
        vitals.iframesUntil = Math.max(vitals.iframesUntil, tick + tuning.iframeTicks);
        const delta = { x: -facing.x * tuning.distance, y: -facing.y * tuning.distance };
        const next = bounds
          ? resolveCircleMove(world.player, delta, bodyRadius, blockers, bounds)
          : { x: world.player.x + delta.x, y: world.player.y + delta.y };
        world.player = next;
        move(next);
        this.pushSkillFx(world, skill.id, next, bodyRadius + 0.2, tick, tick + flash + 2);
        world.swing = {
          kind: 'dodge',
          x: next.x,
          y: next.y,
          radius: bodyRadius,
          untilTick: tick + flash,
        };
        this.fireSkillShot(
          world,
          skill.id,
          'ranged',
          facing,
          { ...tuning, splashRadius: 0 },
          strike,
          bodyRadius,
          blockers,
        );
        return 'used';
      }
      case 'bolt': {
        this.fireSkillShot(world, skill.id, 'magic', facing, tuning, strike, bodyRadius, blockers);
        world.swing = {
          kind: 'magic',
          x: world.player.x,
          y: world.player.y,
          radius: tuning.radius,
          untilTick: tick + flash,
        };
        return 'used';
      }
    }
  }

  private aimPoint(world: CombatSlice, range: number): Vec {
    const aim = world.aim ?? {
      x: world.player.x + world.vitals.facingX * range,
      y: world.player.y + world.vitals.facingY * range,
    };
    const dx = aim.x - world.player.x;
    const dy = aim.y - world.player.y;
    const length = Math.hypot(dx, dy);
    if (length <= range) return { x: aim.x, y: aim.y };
    return { x: world.player.x + (dx / length) * range, y: world.player.y + (dy / length) * range };
  }

  private fireSkillShot(
    world: CombatSlice,
    skillId: string,
    style: 'magic' | 'ranged',
    direction: Vec,
    bolt: {
      speedPerTick: number;
      radius: number;
      splashRadius: number;
      range: number;
      lifetimeTicks: number;
    },
    strike: { scaled: number; crit: boolean },
    bodyRadius: number,
    blockers: readonly Shape[],
  ): void {
    const spawnDistance = bodyRadius + bolt.radius + SPAWN_GAP;
    const x = world.player.x + direction.x * spawnDistance;
    const y = world.player.y + direction.y * spawnDistance;
    if (circleHitsAny({ x, y }, bolt.radius, blockers)) return;
    this.shotSerial += 1;
    world.projectiles.push({
      id: `shot-${this.shotSerial}`,
      zoneId: world.zoneId,
      style,
      x,
      y,
      vx: direction.x * bolt.speedPerTick,
      vy: direction.y * bolt.speedPerTick,
      radius: bolt.radius,
      scaled: strike.scaled,
      crit: strike.crit,
      splashRadius: bolt.splashRadius,
      range: bolt.range,
      ttl: bolt.lifetimeTicks,
      originX: x,
      originY: y,
      skillId,
    });
  }

  private monstersIn(
    world: CombatSlice,
    zoneId: string,
    center: Vec,
    radius: number,
  ): MonsterActor[] {
    return world.monsters
      .filter(
        (monster) =>
          monster.alive &&
          monster.zoneId === zoneId &&
          Math.hypot(monster.x - center.x, monster.y - center.y) <= radius + monster.bodyRadius,
      )
      .sort((a, b) => a.id.localeCompare(b.id));
  }

  /**
   * Stun and slow. A stun cancels an ordinary monster's windup. The boss gets
   * a shorter status, and a telegraph it already marked still lands.
   */
  private applyStatus(
    monster: MonsterActor,
    tick: number,
    status: { stunTicks?: number; slowTicks?: number; slowFactor?: number },
  ): void {
    const share = monster.boss ? (this.options.bossStatusMultiplier ?? 1) : 1;
    if (status.stunTicks) {
      const until = tick + Math.max(1, Math.round(status.stunTicks * share));
      if (monster.boss) {
        monster.boss.stunnedUntil = Math.max(monster.boss.stunnedUntil, until);
      } else {
        monster.stunnedUntil = Math.max(monster.stunnedUntil ?? 0, until);
        monster.windupUntil = 0;
      }
    }
    if (status.slowTicks && status.slowFactor !== undefined) {
      monster.slowUntil = Math.max(
        monster.slowUntil ?? 0,
        tick + Math.max(1, Math.round(status.slowTicks * share)),
      );
      monster.slowFactor = status.slowFactor;
    }
  }

  private pushSkillFx(
    world: CombatSlice,
    skillId: string,
    at: Vec,
    radius: number,
    startTick: number,
    untilTick: number,
  ): void {
    this.skillSerial += 1;
    world.skillFx.push({
      id: `fx-${this.skillSerial}`,
      skillId,
      zoneId: world.zoneId,
      x: at.x,
      y: at.y,
      radius,
      startTick,
      untilTick,
    });
  }

  /** Lands every delayed skill hit whose tick has come. Effects in another zone fizzle. */
  private stepSkillEffects(world: CombatSlice, tick: number): void {
    const kept: SkillEffect[] = [];
    for (const effect of world.skillEffects) {
      if (effect.zoneId !== world.zoneId) continue;
      if (effect.landTick > tick) {
        kept.push(effect);
        continue;
      }
      const center = effect.followPlayer ? world.player : effect;
      if (effect.followPlayer) {
        this.pushSkillFx(
          world,
          effect.skillId,
          center,
          effect.radius,
          tick,
          tick + this.options.rules.hurtFlashTicks,
        );
      }
      for (const target of this.monstersIn(world, effect.zoneId, center, effect.radius)) {
        this.hurtMonster(
          world,
          target,
          mitigate(effect.scaled, target.defence, this.options.rules.minDamage),
          tick,
          effect.crit,
        );
      }
    }
    world.skillEffects = kept;
  }

  step(world: CombatSlice, tick: number, zones: ReadonlyMap<string, ZoneMap>): void {
    this.regenMana(world);
    this.stepMonsters(world, tick, zones);
    this.stepProjectiles(world, tick, zones);
    this.stepSkillEffects(world, tick);
    world.skillFx = world.skillFx.filter(
      (fx) => fx.untilTick >= tick && fx.zoneId === world.zoneId,
    );
    const keep = this.options.rules.feedbackTicks;
    world.feedback = world.feedback.filter((event) => tick - event.tick <= keep);
    if (world.swing && world.swing.untilTick < tick) world.swing = null;
  }

  private stepMonsters(
    world: CombatSlice,
    tick: number,
    zones: ReadonlyMap<string, ZoneMap>,
  ): void {
    const snapshot = world.monsters.map((monster) => ({
      id: monster.id,
      x: monster.x,
      y: monster.y,
      alive: monster.alive,
      zoneId: monster.zoneId,
      bodyRadius: monster.bodyRadius,
    }));
    for (const monster of world.monsters) {
      if (monster.boss) {
        this.stepBossActor(world, monster, tick, zones);
        continue;
      }
      if (!monster.alive) {
        if (tick >= monster.respawnAt) this.reviveMonster(monster, tick);
        continue;
      }
      if (monster.zoneId !== world.zoneId) continue;
      const zone = zones.get(monster.zoneId);
      if (!zone) continue;
      const bounds = mapBounds(zone);
      const push = separation(monster, snapshot);
      if (push.x !== 0 || push.y !== 0) {
        const moved = resolveCircleMove(monster, push, monster.bodyRadius, zone.blockers, bounds);
        monster.x = moved.x;
        monster.y = moved.y;
      }
      if (tick < (monster.stunnedUntil ?? 0)) continue;
      const slowed = tick < (monster.slowUntil ?? 0) ? (monster.slowFactor ?? 1) : 1;
      const distanceToPlayer = Math.hypot(world.player.x - monster.x, world.player.y - monster.y);
      const distanceToHome = Math.hypot(monster.homeX - monster.x, monster.homeY - monster.y);
      const previousAi = monster.ai;
      monster.ai = nextMonsterAi({
        ai: monster.ai,
        distanceToPlayer,
        distanceToHome,
        aggroRadius: monster.aggroRadius,
        leashRadius: monster.leashRadius,
        attackRange: monster.attackRange,
        homeArrive: this.options.rules.homeArrive,
        playerAlive: world.vitals.alive,
      });
      if (monster.ai === 'return' && previousAi !== 'return') {
        monster.hp = monster.maxHp;
        monster.windupUntil = 0;
      }
      if (monster.ai === 'chase' || monster.ai === 'return') {
        const target =
          monster.ai === 'chase' ? world.player : { x: monster.homeX, y: monster.homeY };
        this.face(monster, target.x - monster.x, target.y - monster.y);
        const next = steerTowards(
          monster,
          target,
          monster.moveSpeedPerTick * slowed,
          monster.bodyRadius,
          zone.blockers,
          bounds,
        );
        monster.x = next.x;
        monster.y = next.y;
      } else if (monster.ai === 'attack') {
        this.face(monster, world.player.x - monster.x, world.player.y - monster.y);
      }
      this.resolveMonsterAttack(
        world,
        monster,
        tick,
        Math.hypot(world.player.x - monster.x, world.player.y - monster.y),
      );
    }
  }

  /**
   * The boss only comes back while the player is outside its zone, so it
   * never pops into the hall mid-visit.
   */
  private stepBossActor(
    world: CombatSlice,
    boss: MonsterActor,
    tick: number,
    zones: ReadonlyMap<string, ZoneMap>,
  ): void {
    const def = this.options.boss;
    if (!def) return;
    if (!boss.alive) {
      if (tick >= boss.respawnAt && world.zoneId !== boss.zoneId) {
        boss.alive = true;
        boss.respawnAt = 0;
        boss.hurtUntil = 0;
        world.telegraphs = resetBoss(boss, world.telegraphs);
      }
      return;
    }
    const zone = zones.get(boss.zoneId);
    if (!zone) return;
    // Between fights (asleep, untouched, full HP) the boss matches the player's level.
    const state = boss.boss;
    if (state && !state.engaged && !state.provoked && boss.hp === boss.maxHp) {
      this.bossFightLevel = this.playerLevel;
      this.bossFightMountScale = { ...this.mountBossScale };
      const scaled = Math.max(
        1,
        Math.round(bossHpForLevel(def, this.bossFightLevel) * this.bossFightMountScale.hp),
      );
      boss.maxHp = scaled;
      boss.hp = scaled;
    }
    const damageScale =
      bossDamageForLevel(def, this.bossFightLevel) * this.bossFightMountScale.damage;
    world.telegraphs = stepBoss(boss, def, {
      tick,
      zoneId: world.zoneId,
      player: world.player,
      playerAlive: world.vitals.alive,
      telegraphs: world.telegraphs,
      blockers: zone.blockers,
      bounds: mapBounds(zone),
      rng: this.rng,
      hurtPlayer: (damage) =>
        this.hurtPlayer(
          world,
          mitigate(
            Math.round(damage * damageScale),
            this.playerDefence(),
            this.options.rules.minDamage,
          ),
          tick,
        ),
      nextTelegraphId: () => {
        this.telegraphSerial += 1;
        return `telegraph-${this.telegraphSerial}`;
      },
    });
  }

  /**
   * A swing spends its cooldown when the windup starts. Damage is checked
   * only when the windup ends, so a dodge or a step out of range avoids it.
   * A windup of 0 hits on the same tick, which the unit fixtures use.
   */
  private resolveMonsterAttack(
    world: CombatSlice,
    monster: MonsterActor,
    tick: number,
    distanceToPlayer: number,
  ): void {
    if (monster.windupUntil > 0) {
      if (tick < monster.windupUntil) return;
      monster.windupUntil = 0;
      if (distanceToPlayer <= monster.attackRange) {
        this.hurtPlayer(
          world,
          mitigate(monster.damage, this.playerDefence(), this.options.rules.minDamage),
          tick,
        );
      }
      return;
    }
    if (monster.ai !== 'attack' || !world.vitals.alive) return;
    if (!cooldownReady(monster.attackReadyAt, tick)) return;
    monster.attackReadyAt = armCooldown(tick, monster.attackCooldownTicks);
    if (monster.attackWindupTicks <= 0) {
      if (distanceToPlayer <= monster.attackRange) {
        this.hurtPlayer(
          world,
          mitigate(monster.damage, this.playerDefence(), this.options.rules.minDamage),
          tick,
        );
      }
      return;
    }
    monster.windupUntil = tick + monster.attackWindupTicks;
  }

  private stepProjectiles(
    world: CombatSlice,
    tick: number,
    zones: ReadonlyMap<string, ZoneMap>,
  ): void {
    const kept: ProjectileActor[] = [];
    for (const shot of world.projectiles) {
      if (shot.zoneId !== world.zoneId) continue;
      const zone = zones.get(shot.zoneId);
      const start = { x: shot.x, y: shot.y };
      const end = { x: shot.x + shot.vx, y: shot.y + shot.vy };
      shot.ttl -= 1;
      const impact = this.firstImpact(world, shot, start, end);
      if (impact) {
        this.applyImpact(world, shot, impact, tick);
        continue;
      }
      shot.x = end.x;
      shot.y = end.y;
      const traveled = Math.hypot(shot.x - shot.originX, shot.y - shot.originY);
      const blocked = zone ? circleHitsAny(end, shot.radius, zone.blockers) : false;
      const outside =
        zone !== undefined && (end.x < 0 || end.y < 0 || end.x > zone.width || end.y > zone.height);
      if (shot.ttl <= 0 || traveled > shot.range || blocked || outside) continue;
      kept.push(shot);
    }
    world.projectiles = kept;
  }

  private firstImpact(world: CombatSlice, shot: ProjectileActor, start: Vec, end: Vec): Vec | null {
    let bestT = Number.POSITIVE_INFINITY;
    let impact: Vec | null = null;
    for (const monster of world.monsters) {
      if (!monster.alive || monster.zoneId !== shot.zoneId) continue;
      const reach = shot.radius + monster.bodyRadius;
      const hit = closestOnSegment(start, end, monster);
      if (hit.distance > reach || hit.t > bestT) continue;
      bestT = hit.t;
      impact = hit.point;
    }
    return impact;
  }

  private applyImpact(world: CombatSlice, shot: ProjectileActor, impact: Vec, tick: number): void {
    const rules = this.options.rules;
    const victims = world.monsters.filter((monster) => {
      if (!monster.alive || monster.zoneId !== shot.zoneId) return false;
      const reach = (shot.splashRadius > 0 ? shot.splashRadius : shot.radius) + monster.bodyRadius;
      return Math.hypot(monster.x - impact.x, monster.y - impact.y) <= reach;
    });
    victims.sort((a, b) => a.id.localeCompare(b.id));
    if (shot.splashRadius <= 0 && victims.length > 1) {
      victims.sort(
        (a, b) =>
          Math.hypot(a.x - impact.x, a.y - impact.y) - Math.hypot(b.x - impact.x, b.y - impact.y),
      );
      victims.length = 1;
    }
    for (const victim of victims) {
      this.hurtMonster(
        world,
        victim,
        mitigate(shot.scaled, victim.defence, rules.minDamage),
        tick,
        shot.crit,
      );
    }
  }

  private hurtPlayer(world: CombatSlice, amount: number, tick: number): void {
    const vitals = world.vitals;
    if (amount <= 0 || !vitals.alive || vitals.godMode || tick < vitals.iframesUntil) return;
    vitals.hp = Math.max(0, vitals.hp - amount);
    vitals.hurtUntil = tick + this.options.rules.hurtFlashTicks;
    this.pushFeedback(world, tick, world.player, 'damage', amount, false);
    if (vitals.hp <= 0) {
      vitals.alive = false;
      vitals.hp = 0;
    }
  }

  private hurtMonster(
    world: CombatSlice,
    monster: MonsterActor,
    amount: number,
    tick: number,
    crit: boolean,
  ): void {
    if (!monster.alive) return;
    const beforeHp = monster.hp;
    monster.hp = Math.max(0, monster.hp - amount);
    const dealt = beforeHp - monster.hp;
    monster.hurtUntil = tick + this.options.rules.hurtFlashTicks;
    this.pushFeedback(world, tick, monster, 'damage', amount, crit);
    const killed = monster.hp <= 0;
    if (monster.boss && !killed) monster.boss.provoked = true;
    if (killed) {
      monster.alive = false;
      monster.hp = 0;
      monster.ai = 'idle';
      monster.respawnAt = tick + monster.respawnTicks;
      if (monster.boss) {
        monster.windupUntil = 0;
        monster.boss = { ...freshBossState(), phase: monster.boss.phase };
        world.telegraphs = world.telegraphs.filter(
          (telegraph) => telegraph.sourceId !== monster.id,
        );
      }
    }
    if (!world.vitals.alive) return;
    if (killed) {
      world.vitals.xp += monster.xp;
      const bonus = this.capGearHeal(world, tick, this.gear.healOnKillBonus);
      this.healPlayer(world, tick, this.options.rules.healOnKill + bonus);
    }
    if (dealt > 0 && this.gear.lifesteal > 0) {
      const stolen = Math.floor(dealt * this.gear.lifesteal);
      this.healPlayer(world, tick, this.capGearHeal(world, tick, stolen));
    }
  }

  /** How much of a gear heal the per-period cap still allows. */
  private capGearHeal(world: CombatSlice, tick: number, amount: number): number {
    if (amount <= 0) return 0;
    const cap = this.options.rules.gearHealCap;
    if (!cap) return amount;
    if (tick >= this.gearHealPeriodStart + cap.periodTicks) {
      this.gearHealPeriodStart = tick;
      this.gearHealUsed = 0;
    }
    const budget = Math.floor(world.vitals.maxHp * cap.maxHpFraction);
    const allowed = Math.max(0, Math.min(amount, budget - this.gearHealUsed));
    this.gearHealUsed += allowed;
    return allowed;
  }

  private healPlayer(world: CombatSlice, tick: number, amount: number): void {
    if (amount <= 0) return;
    const before = world.vitals.hp;
    world.vitals.hp = healOnKill(before, world.vitals.maxHp, amount);
    const gained = world.vitals.hp - before;
    if (gained > 0) this.pushFeedback(world, tick, world.player, 'heal', gained, false);
  }

  private reviveMonster(monster: MonsterActor, tick: number): void {
    monster.alive = true;
    monster.hp = monster.maxHp;
    monster.ai = 'idle';
    monster.x = monster.homeX;
    monster.y = monster.homeY;
    monster.respawnAt = 0;
    monster.hurtUntil = 0;
    monster.stunnedUntil = 0;
    monster.slowUntil = 0;
    monster.attackReadyAt = armCooldown(tick, monster.attackCooldownTicks);
  }

  private pushFeedback(
    world: CombatSlice,
    tick: number,
    at: Vec,
    kind: 'damage' | 'heal' | 'level-up',
    amount: number,
    crit: boolean,
  ): void {
    this.feedbackSerial += 1;
    world.feedback.push({
      id: this.feedbackSerial,
      tick,
      zoneId: world.zoneId,
      x: at.x,
      y: at.y,
      kind,
      amount,
      crit,
    });
  }

  private playerDefence(): number {
    return defenceFor(this.options.rules.defencePerVit, this.combatStats().VIT);
  }

  private face(monster: MonsterActor, dx: number, dy: number): void {
    const length = Math.hypot(dx, dy);
    if (length < 1e-6) return;
    monster.facingX = dx / length;
    monster.facingY = dy / length;
  }
}

function mapBounds(zone: ZoneMap): Aabb {
  return { minX: 0, minY: 0, maxX: zone.width, maxY: zone.height };
}

function separation(
  monster: MonsterActor,
  others: readonly {
    id: string;
    x: number;
    y: number;
    alive: boolean;
    zoneId: string;
    bodyRadius: number;
  }[],
): Vec {
  let x = 0;
  let y = 0;
  for (const other of others) {
    if (!other.alive || other.id === monster.id || other.zoneId !== monster.zoneId) continue;
    const dx = monster.x - other.x;
    const dy = monster.y - other.y;
    const distance = Math.hypot(dx, dy);
    const min = monster.bodyRadius + other.bodyRadius;
    if (distance > 0 && distance < min) {
      x += (dx / distance) * (min - distance);
      y += (dy / distance) * (min - distance);
    }
  }
  return { x, y };
}

function closestOnSegment(
  start: Vec,
  end: Vec,
  center: Vec,
): { t: number; distance: number; point: Vec } {
  const dx = end.x - start.x;
  const dy = end.y - start.y;
  const lengthSquared = dx * dx + dy * dy;
  let t = 0;
  if (lengthSquared > 0) {
    t = ((center.x - start.x) * dx + (center.y - start.y) * dy) / lengthSquared;
    t = Math.min(1, Math.max(0, t));
  }
  const point = { x: start.x + dx * t, y: start.y + dy * t };
  return { t, distance: Math.hypot(center.x - point.x, center.y - point.y), point };
}
