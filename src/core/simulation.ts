import { rollHiddenMount, type HiddenDungeonRules, type MountDropEffect } from './hiddenDungeon.ts';
import { SAVE_LIMITS } from './save/character.ts';
import { withArticle } from './text.ts';
import { CombatSession, type CombatSlice } from './combat/session.ts';
import {
  LootSession,
  bagIsFull,
  freshLootSlice,
  type KillSite,
  type LootSlice,
} from './loot/session.ts';
import {
  emptyEquipment,
  isEquipSlot,
  isRarityId,
  type Equipment,
  type GearMods,
  type GroundItem,
  type ItemInstance,
  type LootNotice,
  type LootRules,
  rarityLabel,
} from './loot/types.ts';
import { createBossActor } from './combat/boss.ts';
import {
  classBonusStats,
  classDef,
  eligibleClasses,
  isClassId,
  rollClassRarity,
  skillSlots,
} from './classes/rules.ts';
import type { CharacterClass, ClassId, ClassRules, SkillSlot } from './classes/types.ts';
import { isClassChangeItem } from './loot/roll.ts';
import { spawnCampMonsters } from './combat/spawn.ts';
import { dormantVitals, type CombatOptions } from './combat/types.ts';
import type {
  CombatFeedback,
  MonsterActor,
  ProjectileActor,
  SkillEffect,
  SkillFx,
  SwingState,
  Telegraph,
  Vitals,
} from './combat/types.ts';
import {
  abandonQuest,
  acceptQuest,
  completeQuestObjective,
  freshQuestLog,
  normalizeQuestLog,
  recordProgress,
  reopenClassQuest,
  resetClassQuests,
  resetStandardQuests,
  turnInQuest,
  wantsProgress,
} from './quests/log.ts';
import {
  freshWorldProgress,
  withinTalkRange,
  type HerbNode,
  type QuestEntry,
  type QuestRules,
  type WorldProgress,
} from './quests/types.ts';
import {
  applyLevelUp,
  confirmAllocation,
  progressAtLevel,
  xpIntoLevel,
  xpToNextLevel,
  xpToReachLevel,
  zeroStats,
  type ProgressionRules,
  type Stats,
} from './progression.ts';
import { CHARACTER_SAVE_VERSION, type CharacterSave } from './save/character.ts';
import {
  circleHitsAny,
  circleHitsShape,
  clearReach,
  nearestFree,
  resolveCircleMove,
} from './world/collision.ts';
import type { Aabb, SpawnPoint, Vec, ZoneMap } from './world/types.ts';
import { SeededRng } from './rng.ts';
import {
  betterMount,
  bossMountScaling,
  mountBonusStats,
  mountGradeDef,
  mountSpeedMultiplier,
  type MountRules,
} from './mounts.ts';
import { isMountGrade, type MountGrade } from './quests/types.ts';

const ATTACK_STYLES = ['melee', 'magic', 'ranged'] as const;

export type AttackStyle = (typeof ATTACK_STYLES)[number];

/** Shown when a quest reward would not fit in the bag. */
export const BAG_FULL_TURN_IN =
  'Your bag is full. Make room for the reward, then turn the quest in.';

/** Shown when a classed player tries to turn in the special class quest. */
/** A refused skill (no mana) is announced at most once per this many ticks. */
const MANA_NOTICE_TICKS = 20;
/**
 * M10 fix (proposed): characters below this level get a warning before and on
 * entering Whispering Hollow. It is a warning only; entry is never blocked.
 * QA: a level 5 character died in 12.6 s there versus 18.9 s in the regular dungeon.
 */
export const HIDDEN_WARN_BELOW_LEVEL = 8;
export const HIDDEN_LEVEL_WARNING =
  'Warning: the monsters in Whispering Hollow are much stronger than in the regular dungeon. You can still enter, but be ready to retreat.';

export const CLASSED_TURN_IN =
  'You already have a class. Use a Class Change item to become classless, then turn this in.';

/** Shown when a Class Change item is used while classless. */
export const CLASSLESS_CLASS_CHANGE = 'You have no class to change. The item is kept.';

export type Command =
  | { type: 'move'; x: number; y: number }
  | { type: 'aim'; x: number; y: number }
  | { type: 'attack'; style: AttackStyle }
  | { type: 'set-style'; style: AttackStyle }
  | { type: 'dodge' }
  | { type: 'use-item'; itemId: string }
  | { type: 'teleport'; zoneId: string; spawnId: string }
  | { type: 'teleport'; zoneId: string; x: number; y: number }
  | { type: 'respawn' }
  | { type: 'set-god-mode'; enabled: boolean }
  | { type: 'kill-all' }
  | { type: 'spawn-monster'; monsterId: string }
  | { type: 'set-hp'; hp: number }
  | { type: 'grant-xp'; amount: number }
  | { type: 'set-level'; level: number }
  | { type: 'allocate'; points: Stats }
  | { type: 'spawn-item'; rarity: string; slot: string; baseId?: string }
  | { type: 'grant-loot' }
  | { type: 'clear-inventory' }
  | { type: 'set-drop-rate'; multiplier: number }
  | { type: 'set-forced-rarity'; rarity: string | null }
  | { type: 'equip'; instanceId: string }
  | { type: 'unequip'; slot: string }
  | { type: 'drop-item'; instanceId: string }
  | { type: 'accept-quest'; questId: string }
  | { type: 'turn-in-quest'; questId: string }
  | { type: 'abandon-quest'; questId: string }
  | { type: 'complete-quest'; questId: string }
  | { type: 'reset-quests' }
  | { type: 'set-boss-phase'; phase: 1 | 2 }
  | { type: 'set-boss-hp'; hp: number }
  | { type: 'kill-boss' }
  | { type: 'use-skill'; slot: 0 | 1 | 2 }
  | { type: 'unlock-class'; classId: string }
  | { type: 'choose-class'; classId: string }
  | { type: 'set-class'; classId: string | null; rarity?: string }
  | { type: 'reset-class-quests' }
  | { type: 'set-extra-skill-unlock'; enabled: boolean }
  | { type: 'refill-mana' }
  | { type: 'spawn-class-change'; rarity: string }
  | { type: 'open-hidden-dungeon' }
  /** Debug: award a hidden-dungeon mount drop of the given grade. */
  | { type: 'debug-hidden-mount'; grade: 'rare' | 'epic' | 'legendary' }
  | { type: 'toggle-mount' }
  /** Debug/tests: set the best owned mount grade directly (null removes the mount). */
  | { type: 'set-mount-grade'; grade: MountGrade | null };

export interface ZoneTransition {
  fromZone: string;
  toZone: string;
  spawnId: string;
  tick: number;
}

export interface CharacterProgress {
  level: number;
  stats: Stats;
  baseStats: Stats;
  allocated: Stats;
  unspent: number;
  /** Tick through which the level-up flash stays up. 0 means none. */
  levelUpUntil: number;
  xpIntoLevel: number;
  xpForNext: number;
  atCap: boolean;
}

export interface WorldState {
  tick: number;
  zoneId: string;
  player: { x: number; y: number };
  lastAttack: { style: AttackStyle; tick: number } | null;
  lastItemUse: { itemId: string; tick: number } | null;
  lastTransition: ZoneTransition | null;
  vitals: Vitals;
  progress: CharacterProgress;
  monsters: MonsterActor[];
  projectiles: ProjectileActor[];
  feedback: CombatFeedback[];
  swing: SwingState | null;
  items: ItemInstance[];
  equipment: Equipment;
  ground: GroundItem[];
  notices: LootNotice[];
  gear: GearMods;
  lootCapacity: number;
  telegraphs: Telegraph[];
  gold: number;
  quests: QuestEntry[];
  herbs: HerbNode[];
  world: WorldProgress;
  /** True while the player stands close enough to talk to the quest giver. */
  nearQuestGiver: boolean;
  skillEffects: SkillEffect[];
  skillFx: SkillFx[];
  aim: Vec | null;
  /** Null is classless. */
  characterClass: CharacterClass | null;
  /** The special class quest was turned in; the player still has to pick a class. */
  classChoicePending: boolean;
  /** Path A: classes the classless character's own stats qualify for now. */
  classOffer: ClassId[];
  /** Debug: the Legendary+ skill is usable at any rarity. */
  extraSkillsUnlocked: boolean;
  lastSkill: { skillId: string; tick: number } | null;
  /** The last skill refused for lack of mana, so the HUD can flash it. */
  skillRefused: { skillId: string; tick: number; need: number } | null;
  /** M9: best owned mount grade, or null with no mount. Only the best grade counts. */
  mountGrade: MountGrade | null;
  /** M9: riding the mount now. Riding adds only speed. */
  mounted: boolean;
  /** M10: the character has opened the hidden dungeon entrance. Permanent. */
  hiddenDungeonOpen: boolean;
  /** M10: short visual for the latest mount drop; not saved. */
  mountDropEffect: MountDropEffect | null;
}

export interface SimulationOptions {
  seed: number;
  moveSpeedPerTick: number;
  spawn: { x: number; y: number };
  bounds?: { minX: number; minY: number; maxX: number; maxY: number };
  zones?: readonly ZoneMap[];
  startingZone?: string;
  startingSpawn?: string;
  bodyRadius?: number;
  transitionLockTicks?: number;
  combat?: CombatOptions;
  progression?: ProgressionRules;
  loot?: LootRules;
  quests?: QuestRules;
  classes?: ClassRules;
  mounts?: MountRules;
  hiddenDungeon?: HiddenDungeonRules;
}

type Queued = Exclude<Command, { type: 'move' } | { type: 'aim' }>;

/**
 * Authoritative world for one client. Callers enqueue commands; only tick()
 * changes state. Phaser reads snapshots and interpolates between them.
 * Movement is normalized, then resolved against the current zone's blockers.
 * Combat, when configured, resolves on the same tick from content numbers.
 */
export class Simulation {
  private readonly rng: SeededRng;
  private readonly moveSpeedPerTick: number;
  private readonly bounds: SimulationOptions['bounds'];
  private readonly bodyRadius: number;
  private readonly transitionLockTicks: number;
  private readonly zoneMaps = new Map<string, ZoneMap>();
  private readonly homeZone: string;
  private readonly homeSpawn: string;
  private readonly origin: Vec;
  private readonly session: CombatSession | null;
  private readonly loot: LootSession | null;
  private readonly progression: ProgressionRules | undefined;
  private readonly questRules: QuestRules | undefined;
  private readonly classRules: ClassRules | undefined;
  private readonly mountRules: MountRules | undefined;
  private readonly hiddenRules: HiddenDungeonRules | undefined;
  /** After opening, wait until the player steps off the threshold before it leads inside. */
  private hiddenEntryHeld = false;
  private state: WorldState;
  private previous: WorldState;
  private pendingMove: { x: number; y: number } | null = null;
  private pendingAim: { x: number; y: number } | null = null;
  private queue: Queued[] = [];
  private savedAt: number | null = null;
  private playTicksBase = 0;
  private playTicksFrom = 0;
  /** Tick of the last "Not enough mana" notice, per skill id. */
  private readonly manaNoticeTick = new Map<string, number>();
  private transitionLock = 0;
  private snapInterpolation = false;
  private previousActors = new Map<string, Vec>();

  constructor(options: SimulationOptions) {
    this.rng = new SeededRng(options.seed);
    this.moveSpeedPerTick = options.moveSpeedPerTick;
    this.bounds = options.bounds;
    this.bodyRadius = options.bodyRadius ?? 0;
    this.transitionLockTicks = options.transitionLockTicks ?? 15;
    this.origin = { x: options.spawn.x, y: options.spawn.y };
    let zoneId = 'default';
    let player = { x: options.spawn.x, y: options.spawn.y };
    if (options.zones) {
      for (const zone of options.zones) {
        if (this.zoneMaps.has(zone.id)) throw new Error(`duplicate zone ${zone.id}`);
        this.zoneMaps.set(zone.id, zone);
      }
      zoneId = options.startingZone ?? options.zones[0]?.id ?? zoneId;
      if (!this.zoneMaps.has(zoneId)) throw new Error(`unknown zone ${zoneId}`);
    }
    this.homeZone = zoneId;
    this.homeSpawn = options.startingSpawn ?? '';
    if (options.startingSpawn) {
      const point = this.spawnPoint(zoneId, options.startingSpawn);
      player = { x: point.x, y: point.y };
    }
    this.session = options.combat ? new CombatSession(options.combat, this.rng) : null;
    this.loot = options.loot ? new LootSession(options.loot, this.rng) : null;
    this.loot?.setPlacer((zone, from, to) => this.placeDrop(zone, from, to));
    this.progression = options.progression;
    this.questRules = options.quests;
    this.classRules = options.classes;
    this.mountRules = options.mounts;
    this.hiddenRules = options.hiddenDungeon;
    const startingStats = options.combat?.stats ?? {
      STR: 10,
      AGI: 10,
      INT: 10,
      VIT: 10,
      DEX: 10,
      LUK: 10,
    };
    this.state = {
      tick: 0,
      zoneId,
      player,
      lastAttack: null,
      lastItemUse: null,
      lastTransition: null,
      vitals: this.session ? this.session.initialVitals() : dormantVitals(),
      progress: this.freshProgress(startingStats),
      monsters: options.combat
        ? [
            ...spawnCampMonsters(
              options.combat.monsters,
              options.combat.camps,
              this.zoneMaps,
              options.seed,
              options.combat.spawnSalt,
              options.combat.spawnGridStep,
              options.combat.zoneScaling,
            ),
            ...(options.combat.boss ? [createBossActor(options.combat.boss)] : []),
          ]
        : [],
      projectiles: [],
      feedback: [],
      swing: null,
      ...freshLootSlice(),
      lootCapacity: options.loot?.capacity ?? 20,
      telegraphs: [],
      gold: 0,
      quests: options.quests ? freshQuestLog(options.quests.quests) : [],
      herbs: options.quests
        ? options.quests.herbs.spots.map((spot) => ({ ...spot, readyAt: 0 }))
        : [],
      world: freshWorldProgress(),
      nearQuestGiver: false,
      skillEffects: [],
      skillFx: [],
      aim: null,
      characterClass: null,
      classChoicePending: false,
      classOffer: [],
      extraSkillsUnlocked: false,
      lastSkill: null,
      skillRefused: null,
      mountGrade: null,
      mounted: false,
      hiddenDungeonOpen: false,
      mountDropEffect: null,
    };
    this.state.nearQuestGiver = this.computeNearGiver();
    this.previous = structuredClone(this.state);
  }

  /** Rarity colours (#rrggbb) from the loot content, for class cosmetics. */
  rarityColors(): Readonly<Record<string, string>> {
    return this.loot?.getRules().colors ?? {};
  }

  /** Classes and skills, or undefined when classes are not configured. */
  getClassRules(): ClassRules | undefined {
    return this.classRules;
  }

  /** The class's three skill slots with ticks left on each cooldown. Empty while classless. */
  skillView(): (SkillSlot & { cooldownLeft: number; cooldownTicks: number })[] {
    const rules = this.classRules;
    if (!rules || !this.session) return [];
    return skillSlots(this.state.characterClass, rules, this.state.extraSkillsUnlocked).map(
      (slot) => ({
        ...slot,
        cooldownLeft:
          this.session?.skillCooldownLeft(this.state, slot.skill.id, this.state.tick) ?? 0,
        cooldownTicks: slot.skill.tuning.cooldownTicks,
      }),
    );
  }

  /** Quest definitions and giver, or undefined when quests are not configured. */
  getQuestRules(): QuestRules | undefined {
    return this.questRules;
  }

  /** Within the boss's leash of its home: the part of the dungeon a fight happens in. */
  private inBossHall(zoneId: string, point: Vec): boolean {
    const boss = this.session?.bossActor(this.state);
    const def = this.session?.bossDef();
    if (!boss || !def || boss.zoneId !== zoneId) return false;
    return Math.hypot(point.x - boss.homeX, point.y - boss.homeY) <= def.leashRadius;
  }

  /** True when the bag can take one more item (a quest reward needs a free slot). */
  bagHasRoom(): boolean {
    if (!this.loot) return true;
    return !bagIsFull(this.lootSlice(), this.state.lootCapacity);
  }

  enqueue(command: Command): void {
    if (command.type === 'move' || command.type === 'aim') {
      if (!Number.isFinite(command.x) || !Number.isFinite(command.y)) {
        throw new Error(`${command.type} must be finite`);
      }
      if (command.type === 'move') this.pendingMove = { x: command.x, y: command.y };
      else this.pendingAim = { x: command.x, y: command.y };
      return;
    }
    if (command.type === 'attack' || command.type === 'set-style') {
      if (!isAttackStyle(command.style)) throw new Error('unknown attack style');
      this.queue.push(
        command.type === 'attack'
          ? { type: 'attack', style: command.style }
          : { type: 'set-style', style: command.style },
      );
      return;
    }
    if (command.type === 'teleport') {
      this.queue.push(this.validTeleport(command));
      return;
    }
    if (command.type === 'use-item') {
      if (command.itemId.trim() === '') throw new Error('item id is required');
      this.queue.push({ type: 'use-item', itemId: command.itemId.trim() });
      return;
    }
    if (command.type === 'spawn-monster') {
      if (!this.session) throw new Error('combat is not configured');
      this.session.knownMonster(command.monsterId);
      this.queue.push({ type: 'spawn-monster', monsterId: command.monsterId });
      return;
    }
    if (command.type === 'set-hp') {
      if (!Number.isFinite(command.hp)) throw new Error('hp must be finite');
      this.queue.push({ type: 'set-hp', hp: command.hp });
      return;
    }
    if (command.type === 'set-god-mode') {
      this.queue.push({ type: 'set-god-mode', enabled: command.enabled });
      return;
    }
    if (command.type === 'grant-xp') {
      if (!Number.isInteger(command.amount) || command.amount <= 0) {
        throw new Error('xp must be a positive integer');
      }
      this.queue.push({ type: 'grant-xp', amount: command.amount });
      return;
    }
    if (command.type === 'set-level') {
      if (!this.progression) throw new Error('progression is not configured');
      if (!Number.isInteger(command.level) || command.level < 1) {
        throw new Error('level must be a positive integer');
      }
      this.queue.push({ type: 'set-level', level: command.level });
      return;
    }
    if (command.type === 'allocate') {
      if (!this.progression) throw new Error('progression is not configured');
      const points = pointSpend(command.points);
      confirmAllocation(
        this.state.progress.stats,
        this.state.progress.allocated,
        this.state.progress.unspent,
        points,
      );
      this.queue.push({ type: 'allocate', points });
      return;
    }
    if (command.type === 'spawn-item') {
      this.queue.push(this.validSpawn(command));
      return;
    }
    if (command.type === 'set-drop-rate') {
      if (!this.loot) throw new Error('loot is not configured');
      this.loot.setDropRate(command.multiplier);
      this.queue.push({ type: 'set-drop-rate', multiplier: command.multiplier });
      return;
    }
    if (command.type === 'set-forced-rarity') {
      if (!this.loot) throw new Error('loot is not configured');
      if (command.rarity !== null && !isRarityId(command.rarity)) throw new Error('unknown rarity');
      this.queue.push({ type: 'set-forced-rarity', rarity: command.rarity });
      return;
    }
    if (command.type === 'equip') {
      if (!this.loot) throw new Error('loot is not configured');
      if (command.instanceId.trim() === '') throw new Error('item id is required');
      this.queue.push({ type: 'equip', instanceId: command.instanceId });
      return;
    }
    if (command.type === 'unequip') {
      if (!this.loot) throw new Error('loot is not configured');
      if (!isEquipSlot(command.slot)) throw new Error('unknown equipment slot');
      this.queue.push({ type: 'unequip', slot: command.slot });
      return;
    }
    if (command.type === 'drop-item') {
      if (!this.loot) throw new Error('loot is not configured');
      if (command.instanceId.trim() === '') throw new Error('item id is required');
      this.queue.push({ type: 'drop-item', instanceId: command.instanceId });
      return;
    }
    if (
      command.type === 'accept-quest' ||
      command.type === 'turn-in-quest' ||
      command.type === 'abandon-quest' ||
      command.type === 'complete-quest'
    ) {
      const rules = this.questRules;
      if (!rules) throw new Error('quests are not configured');
      if (!rules.quests.some((quest) => quest.id === command.questId)) {
        throw new Error(`unknown quest ${command.questId}`);
      }
      this.queue.push({ type: command.type, questId: command.questId });
      return;
    }
    if (command.type === 'reset-quests') {
      if (!this.questRules) throw new Error('quests are not configured');
      this.queue.push({ type: 'reset-quests' });
      return;
    }
    if (command.type === 'set-boss-phase') {
      if (!this.session?.bossActor(this.state)) throw new Error('no boss is configured');
      if (command.phase !== 1 && command.phase !== 2) throw new Error('boss phase must be 1 or 2');
      this.queue.push({ type: 'set-boss-phase', phase: command.phase });
      return;
    }
    if (command.type === 'set-boss-hp') {
      if (!this.session?.bossActor(this.state)) throw new Error('no boss is configured');
      if (!Number.isFinite(command.hp) || command.hp < 1) {
        throw new Error('boss hp must be a number of at least 1');
      }
      this.queue.push({ type: 'set-boss-hp', hp: command.hp });
      return;
    }
    if (command.type === 'kill-boss') {
      if (!this.session?.bossActor(this.state)) throw new Error('no boss is configured');
      this.queue.push({ type: 'kill-boss' });
      return;
    }
    if (command.type === 'use-skill') {
      if (!this.classRules || !this.session) throw new Error('classes are not configured');
      if (command.slot !== 0 && command.slot !== 1 && command.slot !== 2) {
        throw new Error('skill slot must be 0, 1, or 2');
      }
      this.queue.push({ type: 'use-skill', slot: command.slot });
      return;
    }
    if (command.type === 'unlock-class' || command.type === 'choose-class') {
      if (!this.classRules) throw new Error('classes are not configured');
      if (!isClassId(command.classId)) throw new Error(`unknown class ${command.classId}`);
      this.queue.push({ type: command.type, classId: command.classId });
      return;
    }
    if (command.type === 'set-class') {
      if (!this.classRules) throw new Error('classes are not configured');
      if (command.classId !== null && !isClassId(command.classId)) {
        throw new Error(`unknown class ${command.classId}`);
      }
      if (command.rarity !== undefined && !isRarityId(command.rarity)) {
        throw new Error('unknown rarity');
      }
      this.queue.push(
        command.rarity === undefined
          ? { type: 'set-class', classId: command.classId }
          : { type: 'set-class', classId: command.classId, rarity: command.rarity },
      );
      return;
    }
    if (command.type === 'reset-class-quests') {
      if (!this.questRules) throw new Error('quests are not configured');
      this.queue.push({ type: 'reset-class-quests' });
      return;
    }
    if (command.type === 'set-extra-skill-unlock') {
      this.queue.push({ type: 'set-extra-skill-unlock', enabled: command.enabled === true });
      return;
    }
    if (command.type === 'refill-mana') {
      this.queue.push({ type: 'refill-mana' });
      return;
    }
    if (command.type === 'spawn-class-change') {
      if (!this.loot) throw new Error('loot is not configured');
      if (!isRarityId(command.rarity)) throw new Error('unknown rarity');
      this.queue.push({ type: 'spawn-class-change', rarity: command.rarity });
      return;
    }
    if (command.type === 'toggle-mount') {
      this.queue.push({ type: 'toggle-mount' });
      return;
    }
    if (command.type === 'set-mount-grade') {
      if (command.grade !== null && !isMountGrade(command.grade)) {
        throw new Error('unknown mount grade');
      }
      this.queue.push({ type: 'set-mount-grade', grade: command.grade });
      return;
    }
    if (command.type === 'grant-loot' || command.type === 'clear-inventory') {
      if (!this.loot) throw new Error('loot is not configured');
      this.queue.push(command);
      return;
    }
    this.queue.push(command.type === 'dodge' ? { type: 'dodge' } : command);
  }

  tick(): void {
    this.previous = structuredClone(this.state);
    this.snapshotActors();
    if (this.transitionLock > 0) this.transitionLock -= 1;
    const move = this.pendingMove;
    const aim = this.pendingAim;
    this.pendingMove = null;
    this.pendingAim = null;
    if (move && this.state.vitals.alive) this.applyMove(move);
    if (aim) this.session?.faceToward(this.slice(), aim.x, aim.y);
    const resolvedTick = this.state.tick + 1;
    for (const command of this.queue) this.applyCommand(command, resolvedTick);
    this.queue = [];
    this.session?.setPlayerLevel(this.state.progress.level);
    this.session?.step(this.slice(), resolvedTick, this.zoneMaps);
    const kills = this.collectKills();
    this.resolveLoot(resolvedTick, kills);
    this.resolveHiddenMountDrops(resolvedTick, kills);
    this.resolveQuests(resolvedTick, kills);
    this.noteBossChanges(resolvedTick);
    this.resolveLevels(resolvedTick);
    this.resolveClassOffer(resolvedTick);
    this.state.tick = resolvedTick;
    if (this.zoneMaps.size > 0 && this.state.vitals.alive) this.refreshZone(resolvedTick);
    this.state.nearQuestGiver = this.computeNearGiver();
    if (this.snapInterpolation) {
      this.previous = structuredClone(this.state);
      this.snapInterpolation = false;
    }
  }

  getState(): WorldState {
    return structuredClone(this.state);
  }

  getMap(zoneId: string): ZoneMap {
    const zone = this.zoneMaps.get(zoneId);
    if (!zone) throw new Error(`unknown zone ${zoneId}`);
    return zone;
  }

  getRngState(): number {
    return this.rng.getState();
  }

  toSave(): CharacterSave {
    const tick = this.state.tick;
    const skillCooldowns: Record<string, number> = {};
    for (const [id, readyAt] of Object.entries(this.state.vitals.skillReadyAt)) {
      if (readyAt > tick) skillCooldowns[id] = readyAt - tick;
    }
    return {
      revision: CHARACTER_SAVE_VERSION,
      level: this.state.progress.level,
      xp: this.state.vitals.xp,
      baseStats: { ...this.state.progress.baseStats },
      allocated: { ...this.state.progress.allocated },
      unspent: this.state.progress.unspent,
      zoneId: this.state.zoneId,
      x: this.state.player.x,
      y: this.state.player.y,
      style: this.state.vitals.style,
      placed: true,
      hp: this.state.vitals.hp,
      alive: this.state.vitals.alive,
      items: this.state.items.map((item) => structuredClone(item)),
      equipment: { ...this.state.equipment },
      nextItemSerial: this.loot?.nextSerial() ?? 1,
      gold: this.state.gold,
      quests: this.state.quests.map((entry) => ({ ...entry })),
      world: {
        bossDefeated: this.state.world.bossDefeated,
        bossKills: this.state.world.bossKills,
        bossRespawnTicks: this.session?.bossRespawnRemaining(this.slice(), this.state.tick) ?? 0,
      },
      class: this.state.characterClass ? { ...this.state.characterClass } : null,
      classChoicePending: this.state.classChoicePending,
      ground: this.loot?.groundForSave(this.lootSlice(), this.state.tick) ?? [],
      mana: this.state.vitals.mana,
      skillCooldowns,
      savedAt: this.savedAt,
      playTicks: this.playTicksAt(tick),
      mountGrade: this.state.mountGrade,
      mounted: this.state.mounted,
      hiddenDungeonOpen: this.state.hiddenDungeonOpen,
    };
  }

  /** Time played on this character, in ticks, as of `tick`. */
  private playTicksAt(tick: number): number {
    return this.playTicksBase + Math.max(0, tick - this.playTicksFrom);
  }

  /** Records a write of this character (the title screen shows it). */
  markSaved(savedAt: number): void {
    this.savedAt = savedAt;
  }

  /** Replaces the live character. Throws if the zone in a placed save is unknown. */
  restore(save: CharacterSave): void {
    this.restoreCharacter(save);
    this.savedAt = save.savedAt;
    this.playTicksBase = save.playTicks;
    this.playTicksFrom = this.state.tick;
  }

  private restoreCharacter(save: CharacterSave): void {
    const rules = this.progression;
    if (!rules) throw new Error('progression is not configured');
    if (save.placed && !this.zoneMaps.has(save.zoneId)) {
      throw new Error(`unknown zone ${save.zoneId}`);
    }
    const built = progressAtLevel(save.level, save.baseStats, save.allocated, rules);
    if (built.level !== save.level || built.droppedAllocation || built.unspent !== save.unspent) {
      throw new Error('save does not match this progression');
    }
    this.state.progress.level = built.level;
    this.state.progress.stats = built.stats;
    this.state.progress.baseStats = { ...save.baseStats };
    this.state.progress.allocated = { ...built.allocated };
    this.state.progress.unspent = built.unspent;
    this.state.progress.levelUpUntil = 0;
    this.state.vitals.xp = save.xp;
    this.state.vitals.style = save.style;
    this.state.vitals.alive = true;
    this.state.vitals.godMode = false;
    this.session?.setGodMode(this.slice(), false);
    this.loot?.restore(this.lootSlice(), {
      items: save.items,
      equipment: save.equipment,
      nextItemSerial: save.nextItemSerial,
    });
    // Boss drops and other ground items come back with the time they had left.
    this.loot?.restoreGround(
      this.lootSlice(),
      // A drop must lie on open ground in a known zone; one moved into a wall is dropped.
      save.ground.filter(
        (drop) =>
          this.zoneMaps.size === 0 || this.openGround(drop.zoneId, { x: drop.x, y: drop.y }),
      ),
      this.state.tick,
    );
    this.session?.setGear(this.slice(), this.state.gear);
    this.state.characterClass = this.classRules && save.class ? { ...save.class } : null;
    this.state.classChoicePending = save.classChoicePending && this.state.characterClass === null;
    this.state.extraSkillsUnlocked = false;
    this.session?.clearSkillCooldowns(this.slice());
    // Saved cooldowns keep running from where they were (known skills only).
    const known = new Set(
      this.classRules?.classes.flatMap((entry) => entry.skills.map((skill) => skill.id)),
    );
    for (const [id, left] of Object.entries(save.skillCooldowns)) {
      if (known.has(id) && left > 0) this.state.vitals.skillReadyAt[id] = this.state.tick + left;
    }
    this.state.hiddenDungeonOpen = save.hiddenDungeonOpen === true;
    this.state.mountDropEffect = null;
    this.hiddenEntryHeld = false;
    this.state.mountGrade = this.mountRules ? save.mountGrade : null;
    this.state.mounted =
      this.state.mountGrade !== null &&
      save.mounted &&
      !(this.inDungeon(save.zoneId) && this.mountRules?.dungeon.autoDismountOnEnter === true);
    this.syncClassStats();
    this.syncMountStats();
    this.session?.applyStats(this.slice(), built.stats, false);
    this.session?.setMana(this.slice(), save.mana);
    this.state.gold = save.gold;
    this.state.world = {
      bossDefeated: save.world.bossDefeated,
      bossKills: save.world.bossKills,
    };
    // A dead boss stays dead for the rest of its timer across a reload.
    this.session?.restoreBoss(this.slice(), save.world.bossRespawnTicks, this.state.tick);
    if (this.questRules) {
      this.state.quests = normalizeQuestLog(this.questRules.quests, save.quests).log;
      // A pending class choice is only real once The Calling has been turned in.
      const calling = this.questRules.quests.find((quest) => quest.category === 'class');
      const entry = this.state.quests.find((quest) => quest.id === calling?.id);
      if (entry?.status !== 'done') this.state.classChoicePending = false;
    }
    const maxHp = this.state.vitals.maxHp;
    if (!save.alive) {
      this.state.vitals.hp = maxHp;
      this.syncXpBar();
      this.enterZone(this.homeZone, this.spawnId(this.homeZone), this.state.tick);
      return;
    }
    this.state.vitals.hp = save.hp == null ? maxHp : Math.min(maxHp, Math.max(0, save.hp));
    this.syncXpBar();
    if (!save.placed) return;
    const point = { x: save.x, y: save.y };
    // Never load inside the boss's hall: a reload mid-fight starts at the
    // dungeon entrance instead of beside the boss.
    if (this.inBossHall(save.zoneId, point)) {
      this.enterZone(save.zoneId, this.spawnId(save.zoneId), this.state.tick);
      return;
    }
    if (this.standable(save.zoneId, point)) {
      this.applyTeleport({ type: 'teleport', zoneId: save.zoneId, x: save.x, y: save.y });
      return;
    }
    this.enterZone(save.zoneId, this.spawnId(save.zoneId), this.state.tick);
  }

  /** Wipe: a new level-1 character standing on the home spawn. */
  resetToNewCharacter(): void {
    if (!this.progression) throw new Error('progression is not configured');
    this.savedAt = null;
    this.playTicksBase = 0;
    this.playTicksFrom = this.state.tick;
    const base = { ...this.state.progress.baseStats };
    this.state.progress = this.freshProgress(base);
    this.state.vitals.xp = 0;
    this.state.vitals.style = 'melee';
    this.state.vitals.alive = true;
    this.state.vitals.godMode = false;
    this.state.vitals.hurtUntil = 0;
    this.state.vitals.iframesUntil = 0;
    this.session?.setGodMode(this.slice(), false);
    if (this.loot) {
      this.loot.restore(this.lootSlice(), {
        items: [],
        equipment: emptyEquipment(),
        nextItemSerial: 1,
      });
      this.session?.setGear(this.slice(), this.state.gear);
    }
    this.state.characterClass = null;
    this.state.classChoicePending = false;
    this.state.classOffer = [];
    this.state.extraSkillsUnlocked = false;
    this.session?.clearSkillCooldowns(this.slice());
    this.state.mountGrade = null;
    this.state.mounted = false;
    this.state.hiddenDungeonOpen = false;
    this.state.mountDropEffect = null;
    this.hiddenEntryHeld = false;
    this.syncClassStats();
    this.syncMountStats();
    this.session?.applyStats(this.slice(), this.state.progress.stats, true);
    this.syncXpBar();
    this.state.gold = 0;
    this.state.world = freshWorldProgress();
    this.session?.restoreBoss(this.slice(), 0, this.state.tick);
    if (this.questRules) this.state.quests = freshQuestLog(this.questRules.quests);
    this.loot?.restoreGround(this.lootSlice(), [], this.state.tick);
    if (this.zoneMaps.size > 0) {
      this.enterZone(this.homeZone, this.spawnId(this.homeZone), this.state.tick);
    }
  }

  /** alpha 0 is the previous tick; alpha 1 is the current tick. */
  interpolatePlayer(alpha: number): { x: number; y: number } {
    const t = Math.min(1, Math.max(0, alpha));
    return {
      x: this.previous.player.x + (this.state.player.x - this.previous.player.x) * t,
      y: this.previous.player.y + (this.state.player.y - this.previous.player.y) * t,
    };
  }

  /** Snaps when an actor jumped (respawn) so it does not slide across the map. */
  interpolateActor(id: string, alpha: number): Vec | null {
    const current = this.actorPosition(id);
    if (!current) return null;
    const previous = this.previousActors.get(id);
    if (!previous) return current;
    if (Math.hypot(current.x - previous.x, current.y - previous.y) > 1.5) return current;
    const t = Math.min(1, Math.max(0, alpha));
    return {
      x: previous.x + (current.x - previous.x) * t,
      y: previous.y + (current.y - previous.y) * t,
    };
  }

  private applyCommand(command: Queued, tick: number): void {
    const session = this.session;
    if (command.type === 'attack') {
      this.state.lastAttack = { style: command.style, tick };
      session?.playerAttack(
        this.slice(),
        command.style,
        tick,
        this.bodyRadius,
        this.currentBlockers(),
      );
      return;
    }
    if (command.type === 'set-style') {
      this.state.vitals.style = command.style;
      return;
    }
    if (command.type === 'use-item') {
      this.state.lastItemUse = { itemId: command.itemId, tick };
      this.useItem(command.itemId, tick);
      return;
    }
    if (this.applyClassCommand(command, tick)) return;
    if (command.type === 'toggle-mount') {
      this.toggleMount(tick);
      return;
    }
    if (command.type === 'open-hidden-dungeon') {
      this.openHiddenDungeon(tick);
      return;
    }
    if (command.type === 'debug-hidden-mount') {
      const rules = this.hiddenRules;
      if (!rules || !this.mountRules || this.state.zoneId !== rules.zone.id) return;
      if (rules.mountDrops.requiresExistingMount && this.state.mountGrade === null) return;
      const drop = rules.mountDrops.grades.find((entry) => entry.grade === command.grade);
      if (drop) this.applyHiddenMountDrop(tick, drop, this.state.player);
      return;
    }
    if (command.type === 'set-mount-grade') {
      this.state.mountGrade = this.mountRules ? command.grade : null;
      if (this.state.mountGrade === null) this.state.mounted = false;
      this.syncMountStats();
      return;
    }
    if (command.type === 'teleport') {
      if (!this.state.vitals.alive) return;
      this.applyTeleport(command);
      return;
    }
    if (command.type === 'dodge') {
      const next = session?.playerDodge(
        this.slice(),
        tick,
        this.bodyRadius,
        this.currentBlockers(),
        this.currentBounds(),
      );
      if (next) this.state.player = next;
      return;
    }
    if (command.type === 'respawn') {
      if (!session || this.state.vitals.alive) return;
      session.revivePlayer(this.slice());
      if (this.zoneMaps.size === 0) {
        this.state.player = { x: this.origin.x, y: this.origin.y };
        this.snapInterpolation = true;
        return;
      }
      this.enterZone(this.homeZone, this.homeSpawn, tick);
      return;
    }
    if (command.type === 'grant-xp') {
      this.state.vitals.xp += command.amount;
      return;
    }
    if (command.type === 'set-level') {
      this.applySetLevel(command.level, tick);
      return;
    }
    if (command.type === 'allocate') {
      this.applyAllocation(command.points);
      return;
    }
    if (this.applyQuestCommand(command, tick)) return;
    if (this.applyLoot(command, tick)) return;
    if (!session) return;
    if (command.type === 'set-boss-phase') {
      session.setBossPhase(this.slice(), command.phase, tick);
      return;
    }
    if (command.type === 'set-boss-hp') {
      session.setBossHp(this.slice(), command.hp);
      return;
    }
    if (command.type === 'kill-boss') {
      session.killBoss(this.slice(), tick);
      return;
    }
    if (command.type === 'set-god-mode') session.setGodMode(this.slice(), command.enabled);
    else if (command.type === 'kill-all') session.killAll(this.slice(), tick);
    else if (command.type === 'spawn-monster') session.spawnDebug(this.slice(), command.monsterId);
    else if (command.type === 'set-hp') session.setHp(this.slice(), command.hp);
  }

  private applyMove(move: { x: number; y: number }): void {
    const length = Math.hypot(move.x, move.y);
    if (length === 0) return;
    const speed = mountSpeedMultiplier(
      this.mountRules,
      this.state.mountGrade,
      this.state.mounted,
      this.state.gear.moveSpeedMultiplier,
    );
    const scale = (this.moveSpeedPerTick * speed) / length;
    const delta = { x: move.x * scale, y: move.y * scale };
    const zone = this.zoneMaps.get(this.state.zoneId);
    if (!zone) {
      let x = this.state.player.x + delta.x;
      let y = this.state.player.y + delta.y;
      const bounds = this.bounds;
      if (bounds) {
        x = Math.min(bounds.maxX, Math.max(bounds.minX, x));
        y = Math.min(bounds.maxY, Math.max(bounds.minY, y));
      }
      this.state.player = { x, y };
      return;
    }
    this.state.player = resolveCircleMove(
      this.state.player,
      delta,
      this.bodyRadius,
      zone.blockers,
      { minX: 0, minY: 0, maxX: zone.width, maxY: zone.height },
    );
  }

  private refreshZone(tick: number): void {
    if (this.transitionLock > 0) return;
    const zone = this.zoneMaps.get(this.state.zoneId);
    if (!zone) return;
    for (const trigger of zone.triggers) {
      const hidden = this.hiddenRules && trigger.targetZone === this.hiddenRules.zone.id;
      if (hidden) {
        const touching = circleHitsShape(this.state.player, this.bodyRadius, trigger.shape);
        if (!this.state.hiddenDungeonOpen) continue;
        if (this.hiddenEntryHeld) {
          if (!touching) this.hiddenEntryHeld = false;
          continue;
        }
      }
      if (circleHitsShape(this.state.player, this.bodyRadius, trigger.shape)) {
        this.enterZone(trigger.targetZone, trigger.targetSpawn, tick);
        return;
      }
    }
  }

  hiddenDungeonRules(): HiddenDungeonRules | undefined {
    return this.hiddenRules;
  }

  /** What the player can see or do near the hidden entrance; null anywhere else. */
  hiddenEntranceView(): {
    open: boolean;
    nearEntrance: boolean;
    nearClue: boolean;
    clue: string;
    /** M10 fix: the character is below the proposed warning level (a warning, not a lock). */
    lowLevel: boolean;
  } | null {
    const rules = this.hiddenRules;
    if (!rules || this.state.zoneId !== rules.entrance.fromZone || !this.state.vitals.alive)
      return null;
    const map = this.zoneMaps.get(rules.entrance.fromZone);
    const entrance = map?.markers.find((marker) => marker.kind === 'hidden-entrance');
    const clue = map?.markers.find((marker) => marker.kind === 'hidden-clue');
    if (!entrance) return null;
    const player = this.state.player;
    const nearEntrance =
      Math.hypot(player.x - entrance.x, player.y - entrance.y) <= rules.entrance.interactRadius;
    const nearClue =
      !!clue && Math.hypot(player.x - clue.x, player.y - clue.y) <= rules.entrance.clueRadius;
    if (!nearEntrance && !nearClue) return null;
    return {
      open: this.state.hiddenDungeonOpen,
      nearEntrance,
      nearClue,
      clue: rules.entrance.clue,
      lowLevel: this.state.progress.level < HIDDEN_WARN_BELOW_LEVEL,
    };
  }

  private openHiddenDungeon(tick: number): void {
    const rules = this.hiddenRules;
    const view = this.hiddenEntranceView();
    if (!rules || !view?.nearEntrance || this.state.hiddenDungeonOpen) return;
    this.state.hiddenDungeonOpen = true;
    const map = this.zoneMaps.get(this.state.zoneId);
    this.hiddenEntryHeld =
      map?.triggers.some(
        (trigger) =>
          trigger.targetZone === rules.zone.id &&
          circleHitsShape(this.state.player, this.bodyRadius, trigger.shape),
      ) ?? false;
    this.notify(tick, 'The stone opens. Walk into the passage to enter ' + rules.zone.name + '.');
  }

  private resolveHiddenMountDrops(tick: number, kills: readonly KillSite[]): void {
    const rules = this.hiddenRules;
    if (!rules || !this.mountRules) return;
    for (const kill of kills) {
      if (kill.zoneId !== rules.zone.id) continue;
      if (rules.mountDrops.requiresExistingMount && this.state.mountGrade === null) continue;
      const drop = rollHiddenMount(rules, this.rng);
      if (drop) this.applyHiddenMountDrop(tick, drop, kill);
    }
  }

  private applyHiddenMountDrop(
    tick: number,
    drop: { grade: MountGrade; duplicateGold: number },
    at: Vec,
  ): void {
    const rules = this.hiddenRules;
    if (!rules) return;
    const before = this.state.mountGrade;
    const name = mountGradeDef(this.mountRules, drop.grade)?.name ?? drop.grade;
    let text: string;
    if (betterMount(before, drop.grade) !== before) {
      this.state.mountGrade = drop.grade;
      this.syncMountStats();
      text =
        'Mount drop: ' + name + ' mount! Its stats are always on. Leave the dungeon to ride it.';
    } else {
      const goldBefore = this.state.gold;
      this.state.gold = Math.min(SAVE_LIMITS.gold, goldBefore + drop.duplicateGold);
      const owned = mountGradeDef(this.mountRules, before)?.name ?? '';
      text =
        'Mount drop: ' +
        name +
        ' mount. You keep your ' +
        owned +
        ' mount and receive ' +
        (this.state.gold - goldBefore) +
        ' gold.';
    }
    this.state.mountDropEffect = {
      zoneId: rules.zone.id,
      x: at.x,
      y: at.y,
      grade: drop.grade,
      until: tick + rules.mountDrops.effectTicks,
      text,
    };
    this.loot?.notifyRarity(this.lootSlice(), tick, text, drop.grade);
  }

  private applyTeleport(command: Extract<Command, { type: 'teleport' }>): void {
    if ('spawnId' in command) {
      this.enterZone(command.zoneId, command.spawnId, this.state.tick + 1);
      return;
    }
    const zone = this.zoneMaps.get(command.zoneId);
    if (!zone) throw new Error(`unknown zone ${command.zoneId}`);
    const fromZone = this.state.zoneId;
    this.state.zoneId = command.zoneId;
    if (this.hiddenRules && command.zoneId === this.hiddenRules.zone.id)
      this.state.hiddenDungeonOpen = true;
    this.state.player = clampToMap({ x: command.x, y: command.y }, zone, this.bodyRadius);
    this.transitionLock = this.transitionLockTicks;
    this.snapInterpolation = true;
    this.session?.clearTransient(this.slice());
    if (fromZone !== command.zoneId) {
      this.state.lastTransition = {
        fromZone,
        toZone: command.zoneId,
        spawnId: '',
        tick: this.state.tick + 1,
      };
    }
    this.dismountIfDungeon(this.state.tick + 1);
    // M10 fix: the same one-per-entry warning for a debug teleport into the Hollow.
    if (
      this.hiddenRules &&
      command.zoneId === this.hiddenRules.zone.id &&
      fromZone !== command.zoneId &&
      this.state.progress.level < HIDDEN_WARN_BELOW_LEVEL
    ) {
      this.notify(this.state.tick + 1, HIDDEN_LEVEL_WARNING);
    }
  }

  private enterZone(zoneId: string, spawnId: string, tick: number): void {
    const fromZone = this.state.zoneId;
    // A debug teleport into the zone opens the entrance too, keeping saves consistent.
    if (this.hiddenRules && zoneId === this.hiddenRules.zone.id)
      this.state.hiddenDungeonOpen = true;
    const point = this.spawnPoint(zoneId, spawnId);
    this.state.zoneId = zoneId;
    this.state.player = { x: point.x, y: point.y };
    this.transitionLock = this.transitionLockTicks;
    this.snapInterpolation = true;
    this.session?.clearTransient(this.slice());
    this.state.lastTransition = { fromZone, toZone: zoneId, spawnId, tick };
    this.dismountIfDungeon(tick);
    // M10 fix: warn a low-level character once per entry. Entry is never blocked.
    if (
      this.hiddenRules &&
      zoneId === this.hiddenRules.zone.id &&
      fromZone !== zoneId &&
      this.state.progress.level < HIDDEN_WARN_BELOW_LEVEL
    ) {
      this.notify(tick, HIDDEN_LEVEL_WARNING);
    }
  }

  /**
   * Drops land on open ground the player can walk to: the farthest clear point
   * on the straight line from the dropper toward the wanted spot. A dropper
   * standing inside a blocker first moves to the nearest open point.
   */
  private placeDrop(zoneId: string, from: Vec, to: Vec): Vec {
    const zone = this.zoneMaps.get(zoneId);
    if (!zone) return { x: to.x, y: to.y };
    const bounds = { minX: 0, minY: 0, maxX: zone.width, maxY: zone.height };
    const radius = this.bodyRadius;
    const start = nearestFree(from, radius, zone.blockers, bounds) ?? { x: from.x, y: from.y };
    return clearReach(start, to, radius, zone.blockers, bounds);
  }

  /** A class, or a class choice still to make: classless-only quests do not advance. */
  private classedForQuests(): boolean {
    return this.state.characterClass !== null || this.state.classChoicePending;
  }

  /** Inside the zone and not inside a wall: where a drop may lie. */
  private openGround(zoneId: string, point: Vec): boolean {
    const zone = this.zoneMaps.get(zoneId);
    if (!zone) return false;
    if (point.x < 0 || point.y < 0 || point.x > zone.width || point.y > zone.height) return false;
    return !circleHitsAny(point, 0.05, zone.blockers);
  }

  private standable(zoneId: string, point: Vec): boolean {
    const zone = this.zoneMaps.get(zoneId);
    if (!zone) return false;
    const radius = this.bodyRadius;
    if (
      point.x < radius ||
      point.y < radius ||
      point.x > zone.width - radius ||
      point.y > zone.height - radius
    ) {
      return false;
    }
    return !circleHitsAny(point, radius, zone.blockers);
  }

  private spawnId(zoneId: string): string {
    const zone = this.zoneMaps.get(zoneId);
    if (!zone) throw new Error(`unknown zone ${zoneId}`);
    const spawn = zone.spawns.find((candidate) => candidate.id === 'default') ?? zone.spawns[0];
    if (!spawn) throw new Error(`no spawn in ${zoneId}`);
    return spawn.id;
  }

  private spawnPoint(zoneId: string, spawnId: string): SpawnPoint {
    const zone = this.zoneMaps.get(zoneId);
    if (!zone) throw new Error(`unknown zone ${zoneId}`);
    const spawn = zone.spawns.find((candidate) => candidate.id === spawnId);
    if (!spawn) throw new Error(`unknown spawn ${spawnId} in ${zoneId}`);
    return spawn;
  }

  private validTeleport(command: Extract<Command, { type: 'teleport' }>): Queued {
    if (!this.zoneMaps.has(command.zoneId)) throw new Error(`unknown zone ${command.zoneId}`);
    if ('spawnId' in command) {
      this.spawnPoint(command.zoneId, command.spawnId);
      return { type: 'teleport', zoneId: command.zoneId, spawnId: command.spawnId };
    }
    if (!Number.isFinite(command.x) || !Number.isFinite(command.y)) {
      throw new Error('teleport must be finite');
    }
    return { type: 'teleport', zoneId: command.zoneId, x: command.x, y: command.y };
  }

  private currentBlockers(): readonly ZoneMap['blockers'][number][] {
    return this.zoneMaps.get(this.state.zoneId)?.blockers ?? [];
  }

  private currentBounds(): Aabb | undefined {
    const zone = this.zoneMaps.get(this.state.zoneId);
    if (zone) return { minX: 0, minY: 0, maxX: zone.width, maxY: zone.height };
    return this.bounds;
  }

  private slice(): CombatSlice {
    return this.state;
  }

  private lootSlice(): LootSlice {
    return this.state;
  }

  private lootLuk(): number {
    return this.state.progress.stats.LUK + this.state.gear.stats.LUK;
  }

  /** Monsters that were alive last tick and are dead now. */
  private collectKills(): KillSite[] {
    const kills: KillSite[] = [];
    for (const monster of this.state.monsters) {
      if (monster.alive) continue;
      const before = this.previous.monsters.find((candidate) => candidate.id === monster.id);
      if (!before?.alive) continue;
      kills.push({
        kind: monster.kind,
        name: monster.name,
        x: monster.x,
        y: monster.y,
        zoneId: monster.zoneId,
      });
    }
    return kills;
  }

  private resolveLoot(tick: number, kills: readonly KillSite[]): void {
    const loot = this.loot;
    if (!loot) return;
    const slice = this.lootSlice();
    loot.onKills(slice, tick, kills, this.lootLuk());
    loot.pickup(slice, tick, this.state.player, this.state.vitals.alive);
    loot.expire(slice, tick);
  }

  private applyLoot(command: Queued, tick: number): boolean {
    const loot = this.loot;
    if (!loot) return false;
    const slice = this.lootSlice();
    if (command.type === 'spawn-item') {
      if (!isRarityId(command.rarity) || !isEquipSlot(command.slot)) return true;
      loot.spawnAtPlayer(
        slice,
        tick,
        this.state.player,
        command.rarity,
        command.slot,
        command.baseId,
      );
      return true;
    }
    if (command.type === 'grant-loot') {
      loot.grantRoll(slice, tick, this.state.player, this.lootLuk());
      return true;
    }
    if (command.type === 'clear-inventory') {
      loot.clear(slice);
      this.syncGear();
      return true;
    }
    if (command.type === 'set-drop-rate') {
      loot.setDropRate(command.multiplier);
      return true;
    }
    if (command.type === 'set-forced-rarity') {
      loot.setForcedRarity(
        command.rarity !== null && isRarityId(command.rarity) ? command.rarity : null,
      );
      return true;
    }
    if (command.type === 'equip') {
      loot.equip(slice, command.instanceId);
      this.syncGear();
      return true;
    }
    if (command.type === 'unequip') {
      if (isEquipSlot(command.slot)) loot.unequip(slice, command.slot, tick);
      this.syncGear();
      return true;
    }
    if (command.type === 'drop-item') {
      loot.drop(slice, tick, command.instanceId, this.state.player, {
        x: this.state.vitals.facingX,
        y: this.state.vitals.facingY,
      });
      this.syncGear();
      return true;
    }
    return false;
  }

  private applyQuestCommand(command: Queued, tick: number): boolean {
    const rules = this.questRules;
    if (!rules) return false;
    if (command.type === 'reset-quests') {
      // The class quests are left alone: the town quest is one-time.
      this.state.quests = resetStandardQuests(this.state.quests, rules.quests);
      for (const herb of this.state.herbs) herb.readyAt = 0;
      this.notify(tick, 'Quests reset');
      return true;
    }
    if (command.type === 'reset-class-quests') {
      this.state.quests = resetClassQuests(this.state.quests, rules.quests);
      this.state.classChoicePending = false;
      this.notify(tick, 'Class quests reset');
      return true;
    }
    if (command.type === 'complete-quest') {
      const next = completeQuestObjective(
        this.state.quests,
        rules.quests,
        command.questId,
        this.classedForQuests(),
      );
      if (!next && this.classedForQuests()) {
        this.notify(tick, `${this.questTitle(command.questId)} is classless only`);
      }
      if (next) {
        this.state.quests = next;
        this.notify(tick, `Objective complete: ${this.questTitle(command.questId)}`);
      }
      return true;
    }
    if (command.type === 'abandon-quest') {
      const next = abandonQuest(this.state.quests, command.questId);
      if (next) {
        this.state.quests = next;
        this.notify(tick, `Abandoned: ${this.questTitle(command.questId)}`);
      }
      return true;
    }
    if (command.type === 'accept-quest') {
      if (!this.canTalk()) return true;
      const offered = rules.quests.find((quest) => quest.id === command.questId);
      if (offered?.minLevel !== undefined && this.state.progress.level < offered.minLevel) {
        this.notify(tick, `${offered.title} needs level ${offered.minLevel}`);
        return true;
      }
      const next = acceptQuest(this.state.quests, command.questId);
      if (next) {
        this.state.quests = next;
        this.notify(tick, `Quest accepted: ${this.questTitle(command.questId)}`);
      }
      return true;
    }
    if (command.type === 'turn-in-quest') {
      if (!this.canTalk()) return true;
      const ready = this.state.quests.find((quest) => quest.id === command.questId);
      if (ready?.status !== 'ready') return true;
      const def = rules.quests.find((quest) => quest.id === command.questId);
      // The special class quest is only completable while classless.
      if (def?.requiresClassless && (this.state.characterClass || this.state.classChoicePending)) {
        this.notify(tick, CLASSED_TURN_IN);
        return true;
      }
      // A reward never goes to the floor: the turn-in waits for a free bag slot.
      const needsBag = def ? def.rewards.item !== null || def.rewards.classChange !== null : true;
      if (needsBag && !this.bagHasRoom()) {
        this.notify(tick, BAG_FULL_TURN_IN);
        return true;
      }
      const done = turnInQuest(this.state.quests, rules.quests, command.questId);
      if (!done) return true;
      this.state.quests = done.log;
      const rewards = done.rewards;
      this.state.vitals.xp += rewards.xp;
      this.state.gold = Math.min(999_999_999, this.state.gold + rewards.gold);
      this.notify(
        tick,
        `Quest complete: ${this.questTitle(command.questId)} (+${rewards.xp} XP, +${rewards.gold} gold)`,
      );
      if (rewards.item) {
        this.loot?.grantRewardItem(
          this.lootSlice(),
          tick,
          this.state.player,
          rewards.item.rarity,
          rewards.item.slot,
        );
      }
      if (rewards.classChange) {
        this.loot?.grantClassChange(this.lootSlice(), tick, this.state.player, rewards.classChange);
      }
      if (rewards.mount) {
        const before = this.state.mountGrade;
        this.state.mountGrade = this.mountRules ? betterMount(before, rewards.mount) : before;
        this.syncMountStats();
        if (this.state.mountGrade !== before) {
          const name = mountGradeDef(this.mountRules, this.state.mountGrade)?.name ?? '';
          this.notify(tick, `You received the ${name} mount. Press M to summon or dismiss it.`);
        }
      }
      if (rewards.classChoice) {
        this.state.classChoicePending = true;
        this.notify(tick, 'Choose your class: Warrior, Archer, or Mage');
      }
      return true;
    }
    return false;
  }

  /** Kill, boss, and herb objectives. Only accepted quests count. */
  private resolveQuests(tick: number, kills: readonly KillSite[]): void {
    const rules = this.questRules;
    const bossId = this.session?.bossActor(this.state)?.kind ?? null;
    for (const kill of kills) {
      if (bossId !== null && kill.kind === bossId) {
        this.state.world = {
          bossDefeated: true,
          bossKills: this.state.world.bossKills + 1,
        };
        this.notify(tick, `${kill.name} defeated!`);
      }
      if (!rules) continue;
      const kind = bossId !== null && kill.kind === bossId ? 'dungeon' : 'kill';
      this.advanceQuests(tick, kind, kill.kind);
    }
    if (!rules || !this.state.vitals.alive) return;
    for (const herb of this.state.herbs) {
      if (herb.zoneId !== this.state.zoneId || tick < herb.readyAt) continue;
      const distance = Math.hypot(herb.x - this.state.player.x, herb.y - this.state.player.y);
      if (distance > rules.herbs.gatherRadius) continue;
      if (!wantsProgress(this.state.quests, rules.quests, 'collect', 'herb')) continue;
      herb.readyAt = tick + rules.herbs.respawnTicks;
      this.advanceQuests(tick, 'collect', 'herb', rules.herbs.name);
    }
  }

  private advanceQuests(
    tick: number,
    kind: 'kill' | 'collect' | 'dungeon',
    target: string,
    gathered?: string,
  ): void {
    const rules = this.questRules;
    if (!rules) return;
    const classed = this.classedForQuests();
    if (classed) {
      for (const entry of this.state.quests) {
        const def = rules.quests.find((quest) => quest.id === entry.id);
        if (
          entry.status === 'active' &&
          def?.requiresClassless &&
          def.kind === kind &&
          def.target === target
        ) {
          this.notify(
            tick,
            `${def.title} is classless only: it does not count while you have a class`,
          );
        }
      }
    }
    const result = recordProgress(this.state.quests, rules.quests, kind, target, 1, classed);
    if (result.advanced.length === 0) return;
    this.state.quests = result.log;
    for (const entry of result.advanced) {
      const def = rules.quests.find((quest) => quest.id === entry.id);
      if (!def) continue;
      const label = gathered ? `Gathered ${gathered}` : def.title;
      const text =
        entry.status === 'ready'
          ? `${def.title}: complete. Return to ${rules.giver.name}`
          : `${label} ${entry.progress}/${def.count}`;
      this.notify(tick, text);
    }
  }

  private noteBossChanges(tick: number): void {
    const boss = this.session?.bossActor(this.state);
    if (!boss?.boss || !boss.alive) return;
    const before = this.previous.monsters.find((monster) => monster.id === boss.id);
    if (!before?.boss || !before.alive) return;
    if (!before.boss.engaged && boss.boss.engaged) this.notify(tick, `${boss.name} awakens!`);
    if (before.boss.phase === 1 && boss.boss.phase === 2) {
      this.notify(tick, `${boss.name} is enraged!`);
    }
  }

  /** Path A offer: refreshed each tick from the character's own stats. */
  private resolveClassOffer(tick: number): void {
    const rules = this.classRules;
    if (!rules) return;
    const before = this.state.classOffer;
    const offer = this.state.classChoicePending
      ? []
      : eligibleClasses(this.state.progress.stats, this.state.characterClass, rules);
    const grew = offer.some((id) => !before.includes(id));
    this.state.classOffer = offer;
    if (grew) {
      const names = offer.map((id) => classDef(rules, id).name).join(', ');
      this.notify(
        tick,
        offer.length > 1 ? `Classes unlocked: choose one (${names})` : `Class unlocked: ${names}`,
      );
    }
  }

  private applyClassCommand(command: Queued, tick: number): boolean {
    const rules = this.classRules;
    if (command.type === 'use-skill') {
      this.useSkill(command.slot, tick);
      return true;
    }
    if (command.type === 'set-extra-skill-unlock') {
      this.state.extraSkillsUnlocked = command.enabled;
      return true;
    }
    if (command.type === 'refill-mana') {
      this.session?.refillMana(this.slice());
      return true;
    }
    if (command.type === 'spawn-class-change') {
      if (isRarityId(command.rarity)) {
        this.loot?.spawnClassChange(this.lootSlice(), tick, this.state.player, command.rarity);
      }
      return true;
    }
    if (!rules) return false;
    if (command.type === 'unlock-class') {
      if (!isClassId(command.classId) || this.state.characterClass) return true;
      if (this.state.classChoicePending) return true;
      const offer = eligibleClasses(this.state.progress.stats, null, rules);
      if (!offer.includes(command.classId)) return true;
      const rarity = rollClassRarity(this.rng, rules, null, this.loot?.forcedRarity ?? null);
      this.setClass({ id: command.classId, rarity }, tick);
      return true;
    }
    if (command.type === 'choose-class') {
      if (!isClassId(command.classId) || this.state.characterClass) return true;
      if (!this.state.classChoicePending) return true;
      const rarity = rollClassRarity(
        this.rng,
        rules,
        rules.questRarities,
        this.loot?.forcedRarity ?? null,
      );
      this.state.classChoicePending = false;
      this.setClass({ id: command.classId, rarity }, tick);
      return true;
    }
    if (command.type === 'set-class') {
      if (command.classId === null || !isClassId(command.classId)) {
        this.setClass(null, tick);
        return true;
      }
      const rarity =
        command.rarity !== undefined && isRarityId(command.rarity)
          ? command.rarity
          : rollClassRarity(this.rng, rules, null, this.loot?.forcedRarity ?? null);
      this.state.classChoicePending = false;
      this.setClass({ id: command.classId, rarity }, tick);
      return true;
    }
    return false;
  }

  private setClass(next: CharacterClass | null, tick: number): void {
    const rules = this.classRules;
    this.state.characterClass = next;
    this.session?.clearSkillCooldowns(this.slice());
    this.syncClassStats();
    this.state.classOffer = [];
    if (next && rules) {
      this.notify(
        tick,
        `You are now ${withArticle(`${rarityLabel(next.rarity)} ${classDef(rules, next.id).name}`)}`,
      );
    } else {
      this.notify(tick, 'You are classless');
    }
  }

  private syncClassStats(): void {
    const rules = this.classRules;
    if (!rules || !this.session) return;
    this.session.setClassStats(this.slice(), classBonusStats(this.state.characterClass, rules));
  }

  /** M9: pushes the best owned mount's stat bonus and boss scaling into combat. */
  private syncMountStats(): void {
    if (!this.session) return;
    this.session.setMountStats(
      this.slice(),
      mountBonusStats(this.mountRules, this.state.mountGrade),
    );
    this.session.setMountBossScale(bossMountScaling(this.mountRules, this.state.mountGrade));
  }

  /** Mount rules, or undefined when mounts are not configured. */
  getMountRules(): MountRules | undefined {
    return this.mountRules;
  }

  /** The current move speed multiplier (gear, and the mount while riding). */
  moveSpeedMultiplier(): number {
    return mountSpeedMultiplier(
      this.mountRules,
      this.state.mountGrade,
      this.state.mounted,
      this.state.gear.moveSpeedMultiplier,
    );
  }

  private inDungeon(zoneId: string): boolean {
    return this.mountRules?.dungeonZoneIds.includes(zoneId) ?? zoneId === 'dungeon';
  }

  /** Proposed: entering a dungeon while mounted dismounts the player. */
  private dismountIfDungeon(tick: number): void {
    if (!this.state.mounted || !this.inDungeon(this.state.zoneId)) return;
    if (this.mountRules?.dungeon.autoDismountOnEnter !== true) return;
    this.state.mounted = false;
    this.notify(tick, 'You dismount before entering the dungeon.');
  }

  /** M: summon or dismiss the mount. Combat does not dismount. */
  private toggleMount(tick: number): void {
    if (!this.mountRules || !this.state.vitals.alive) return;
    if (this.state.mountGrade === null) {
      this.notify(tick, 'You have no mount yet.');
      return;
    }
    if (this.state.mounted) {
      this.state.mounted = false;
      this.notify(tick, 'Mount dismissed.');
      return;
    }
    if (this.inDungeon(this.state.zoneId) && !this.mountRules.dungeon.allowSummonInside) {
      this.notify(tick, 'You cannot summon your mount inside a dungeon.');
      return;
    }
    this.state.mounted = true;
    const name = mountGradeDef(this.mountRules, this.state.mountGrade)?.name ?? '';
    this.notify(tick, `${name} mount summoned.`);
  }

  private useSkill(slotIndex: 0 | 1 | 2, tick: number): void {
    const rules = this.classRules;
    const session = this.session;
    if (!rules || !session || !this.state.vitals.alive) return;
    const slot = skillSlots(this.state.characterClass, rules, this.state.extraSkillsUnlocked)[
      slotIndex
    ];
    if (!slot) return;
    if (!slot.unlocked) {
      this.notify(tick, `${slot.skill.name} needs a Legendary or higher class`);
      return;
    }
    const used = session.useSkill(
      this.slice(),
      slot.skill,
      tick,
      this.bodyRadius,
      this.currentBlockers(),
      this.currentBounds(),
      (next) => {
        this.state.player = next;
      },
    );
    if (used === 'used') {
      this.state.lastSkill = { skillId: slot.skill.id, tick };
      return;
    }
    if (used !== 'mana') return;
    const need = slot.skill.tuning.manaCost;
    // Held keys retry every frame: say it once per second for each skill.
    const noticed = this.manaNoticeTick.get(slot.skill.id);
    // The button flash follows the latest refusal of this skill.
    this.state.skillRefused = { skillId: slot.skill.id, tick, need };
    if (noticed === undefined || tick - noticed >= MANA_NOTICE_TICKS) {
      this.manaNoticeTick.set(slot.skill.id, tick);
      this.notify(
        tick,
        `Not enough mana: ${slot.skill.name} needs ${need} (you have ${Math.floor(this.state.vitals.mana)})`,
      );
    }
  }

  /** Bag items that can be used. Today that is only the Class Change item. */
  private useItem(itemId: string, tick: number): void {
    const loot = this.loot;
    const lootRules = this.lootRules();
    if (!loot || !lootRules || !this.state.vitals.alive) return;
    const item = this.state.items.find((candidate) => candidate.instanceId === itemId);
    if (!item || !isClassChangeItem(lootRules, item)) return;
    if (!this.state.characterClass) {
      this.notify(tick, CLASSLESS_CLASS_CHANGE);
      return;
    }
    loot.consume(this.lootSlice(), item.instanceId);
    // Level, stats, gear, and quest progress stay. The special class quest
    // reopens if it was done, so a classless player can earn it again.
    if (this.questRules) {
      this.state.quests = reopenClassQuest(this.state.quests, this.questRules.quests);
    }
    this.setClass(null, tick);
  }

  private lootRules(): LootRules | undefined {
    return this.loot?.getRules();
  }

  private notify(tick: number, text: string): void {
    this.loot?.notify(this.lootSlice(), tick, text);
  }

  private questTitle(id: string): string {
    return this.questRules?.quests.find((quest) => quest.id === id)?.title ?? id;
  }

  private canTalk(): boolean {
    return this.state.vitals.alive && this.computeNearGiver();
  }

  private computeNearGiver(): boolean {
    const rules = this.questRules;
    if (!rules) return false;
    return withinTalkRange(rules.giver, this.state.zoneId, this.state.player);
  }

  private syncGear(): void {
    this.loot?.refreshGear(this.lootSlice());
    this.session?.setGear(this.slice(), this.state.gear);
  }

  private validSpawn(command: Extract<Command, { type: 'spawn-item' }>): Queued {
    if (!this.loot) throw new Error('loot is not configured');
    if (!isRarityId(command.rarity)) throw new Error('unknown rarity');
    if (!isEquipSlot(command.slot)) throw new Error('unknown equipment slot');
    const baseId = command.baseId?.trim();
    if (baseId === '') throw new Error('item id is required');
    return baseId
      ? { type: 'spawn-item', rarity: command.rarity, slot: command.slot, baseId }
      : { type: 'spawn-item', rarity: command.rarity, slot: command.slot };
  }

  private freshProgress(stats: Stats): CharacterProgress {
    const curve = this.progression?.curve;
    return {
      level: 1,
      stats: { ...stats },
      baseStats: { ...stats },
      allocated: zeroStats(),
      unspent: 0,
      levelUpUntil: 0,
      xpIntoLevel: 0,
      xpForNext: curve ? xpToNextLevel(1, curve) : 0,
      atCap: false,
    };
  }

  private resolveLevels(tick: number): void {
    const rules = this.progression;
    if (!rules) {
      this.state.progress.xpIntoLevel = this.state.vitals.xp;
      this.state.progress.xpForNext = 0;
      this.state.progress.atCap = false;
      return;
    }
    const levels: number[] = [];
    while (this.state.progress.level < rules.curve.levelCap) {
      const need = xpToNextLevel(this.state.progress.level, rules.curve);
      if (need <= 0) break;
      const into = this.state.vitals.xp - xpToReachLevel(this.state.progress.level, rules.curve);
      if (into < need) break;
      const gained = applyLevelUp(this.state.progress.stats, this.state.progress.unspent, rules);
      this.state.progress.stats = gained.stats;
      this.state.progress.unspent = gained.unspentPoints;
      this.state.progress.level += 1;
      levels.push(this.state.progress.level);
    }
    if (levels.length > 0) {
      this.session?.applyStats(this.slice(), this.state.progress.stats, rules.refillHpOnLevelUp);
      for (const level of levels) this.session?.noteLevelUp(this.slice(), level, tick);
      this.state.progress.levelUpUntil = tick + rules.levelUpFlashTicks;
    }
    this.syncXpBar();
  }

  private syncXpBar(): void {
    const rules = this.progression;
    if (!rules) return;
    const level = this.state.progress.level;
    this.state.progress.xpIntoLevel = xpIntoLevel(level, this.state.vitals.xp, rules.curve);
    this.state.progress.xpForNext = xpToNextLevel(level, rules.curve);
    this.state.progress.atCap = level >= rules.curve.levelCap;
  }

  private applyAllocation(points: Stats): void {
    const confirmed = confirmAllocation(
      this.state.progress.stats,
      this.state.progress.allocated,
      this.state.progress.unspent,
      points,
    );
    this.state.progress.stats = confirmed.stats;
    this.state.progress.allocated = confirmed.allocated;
    this.state.progress.unspent = confirmed.unspent;
    this.session?.applyStats(this.slice(), confirmed.stats, false);
  }

  private applySetLevel(level: number, tick: number): void {
    const rules = this.progression;
    if (!rules) return;
    const built = progressAtLevel(
      level,
      this.state.progress.baseStats,
      this.state.progress.allocated,
      rules,
    );
    const changed = built.level !== this.state.progress.level;
    this.state.progress.level = built.level;
    this.state.progress.stats = built.stats;
    this.state.progress.baseStats = { ...this.state.progress.baseStats };
    this.state.progress.allocated = built.allocated;
    this.state.progress.unspent = built.unspent;
    this.state.vitals.xp = xpToReachLevel(built.level, rules.curve);
    this.session?.applyStats(this.slice(), built.stats, rules.refillHpOnLevelUp);
    if (changed) {
      this.session?.noteLevelUp(this.slice(), built.level, tick);
      this.state.progress.levelUpUntil = tick + rules.levelUpFlashTicks;
    }
    this.syncXpBar();
  }

  private snapshotActors(): void {
    this.previousActors.clear();
    for (const monster of this.state.monsters) {
      this.previousActors.set(monster.id, { x: monster.x, y: monster.y });
    }
    for (const shot of this.state.projectiles) {
      this.previousActors.set(shot.id, { x: shot.x, y: shot.y });
    }
  }

  private actorPosition(id: string): Vec | null {
    const monster = this.state.monsters.find((candidate) => candidate.id === id);
    if (monster) return { x: monster.x, y: monster.y };
    const shot = this.state.projectiles.find((candidate) => candidate.id === id);
    if (shot) return { x: shot.x, y: shot.y };
    return null;
  }
}

function clampToMap(point: Vec, zone: ZoneMap, radius: number): Vec {
  const minX = radius;
  const minY = radius;
  const maxX = Math.max(radius, zone.width - radius);
  const maxY = Math.max(radius, zone.height - radius);
  return {
    x: Math.min(maxX, Math.max(minX, point.x)),
    y: Math.min(maxY, Math.max(minY, point.y)),
  };
}

function isAttackStyle(style: string): style is AttackStyle {
  return (ATTACK_STYLES as readonly string[]).includes(style);
}

function pointSpend(points: Stats): Stats {
  const next = zeroStats();
  for (const id of Object.keys(next) as (keyof Stats)[]) {
    const value = points[id];
    if (!Number.isInteger(value) || value < 0) {
      throw new Error('pending points must be nonnegative integers');
    }
    next[id] = value;
  }
  return next;
}
