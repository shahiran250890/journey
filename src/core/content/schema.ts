import { z } from 'zod';

const statId = z.enum(['STR', 'AGI', 'INT', 'VIT', 'DEX', 'LUK']);

const statDefinition = z
  .object({
    id: statId,
    startingValue: z.literal(10),
    governs: z.string().min(1),
  })
  .strict();

const progressionSchema = z
  .object({
    status: z.literal('proposed'),
    startingLevel: z.literal(1),
    levelCap: z.number().int().positive(),
    xpForLevelTwo: z.number().int().positive(),
    xpGrowthRatio: z.literal(1.2),
    levelUpAllStats: z.literal(2),
    freePointsPerLevel: z.literal(5),
    unspentPointsPersist: z.literal(true),
    refillHpOnLevelUp: z.literal(true),
    tickHz: z.literal(20),
  })
  .strict();

function classEntry<Thresholds extends z.ZodType, Skills extends z.ZodType>(
  id: 'warrior' | 'archer' | 'mage',
  name: 'Warrior' | 'Archer' | 'Mage',
  thresholds: Thresholds,
  skills: Skills,
) {
  return z
    .object({
      id: z.literal(id),
      name: z.literal(name),
      thresholds,
      baseSkillCount: z.literal(2),
      extraSkillMinRarity: z.literal('legendary'),
      skills,
    })
    .strict();
}

function classlessAttack(id: string, name: string, style: 'melee' | 'ranged' | 'magic') {
  return z
    .object({
      id: z.literal(id),
      name: z.literal(name),
      kind: z.literal('attack'),
      style: z.literal(style),
    })
    .strict();
}

function classlessDodge(id: string, name: string) {
  return z
    .object({
      id: z.literal(id),
      name: z.literal(name),
      kind: z.literal('dodge'),
    })
    .strict();
}

function baseSkill(id: string, name: string, effect?: string) {
  if (effect === undefined) {
    return z
      .object({
        id: z.literal(id),
        name: z.literal(name),
        tier: z.literal('base'),
      })
      .strict();
  }
  return z
    .object({
      id: z.literal(id),
      name: z.literal(name),
      tier: z.literal('base'),
      effect: z.literal(effect),
    })
    .strict();
}

function extraSkill(id: string, name: string) {
  return z
    .object({
      id: z.literal(id),
      name: z.literal(name),
      tier: z.literal('extra'),
      minRarity: z.literal('legendary'),
    })
    .strict();
}

const rarityRecord = <T extends z.ZodType>(value: T) =>
  z
    .object({
      common: value,
      rare: value,
      epic: value,
      legendary: value,
      mythical: value,
      unique: value,
    })
    .strict();

const skillBase = {
  baseDamage: z.number().positive(),
  stat: z.enum(['STR', 'AGI', 'INT']),
  statScale: z.number().nonnegative(),
  cooldownTicks: z.number().int().positive(),
  /** Proposed. Paid from mana when the skill fires. */
  manaCost: z.number().int().nonnegative(),
};

const skillTuningSchema = z.discriminatedUnion('kind', [
  z
    .object({
      kind: z.literal('melee-area'),
      ...skillBase,
      reach: z.number().nonnegative(),
      radius: z.number().positive(),
      stunTicks: z.number().int().positive().optional(),
    })
    .strict(),
  z
    .object({
      kind: z.literal('pulses'),
      ...skillBase,
      radius: z.number().positive(),
      pulses: z.number().int().positive().max(10),
      intervalTicks: z.number().int().positive(),
      delayTicks: z.number().int().nonnegative(),
      range: z.number().nonnegative(),
      followPlayer: z.boolean(),
    })
    .strict(),
  z
    .object({
      kind: z.literal('fan'),
      ...skillBase,
      arrows: z.number().int().min(2).max(9),
      spreadDegrees: z.number().positive().max(120),
      speedPerTick: z.number().positive(),
      radius: z.number().positive(),
      range: z.number().positive(),
      lifetimeTicks: z.number().int().positive(),
    })
    .strict(),
  z
    .object({
      kind: z.literal('roll-shot'),
      ...skillBase,
      distance: z.number().positive(),
      iframeTicks: z.number().int().nonnegative(),
      speedPerTick: z.number().positive(),
      radius: z.number().positive(),
      range: z.number().positive(),
      lifetimeTicks: z.number().int().positive(),
    })
    .strict(),
  z
    .object({
      kind: z.literal('bolt'),
      ...skillBase,
      speedPerTick: z.number().positive(),
      radius: z.number().positive(),
      splashRadius: z.number().nonnegative(),
      range: z.number().positive(),
      lifetimeTicks: z.number().int().positive(),
    })
    .strict(),
  z
    .object({
      kind: z.literal('nova'),
      ...skillBase,
      radius: z.number().positive(),
      slowTicks: z.number().int().positive(),
      slowFactor: z.number().gt(0).lt(1),
    })
    .strict(),
]);

const classStatBonus = z
  .object({
    STR: z.number().int().nonnegative().optional(),
    AGI: z.number().int().nonnegative().optional(),
    INT: z.number().int().nonnegative().optional(),
    VIT: z.number().int().nonnegative().optional(),
    DEX: z.number().int().nonnegative().optional(),
    LUK: z.number().int().nonnegative().optional(),
  })
  .strict();

const hexColor = z.string().regex(/^#[0-9a-fA-F]{6}$/);

/** Proposed M6 numbers: skills, class base-stat bonus, rarity cosmetics, hotkeys. */
const classTuningSchema = z
  .object({
    status: z.literal('proposed'),
    hotkeys: z.tuple([z.literal('KeyQ'), z.literal('KeyF'), z.literal('KeyR')]),
    /** Thresholds read the character's own stats: level growth plus spent points, not gear. */
    thresholdStats: z.literal('character'),
    classBonus: z
      .object({ warrior: classStatBonus, archer: classStatBonus, mage: classStatBonus })
      .strict(),
    rarityBonusMultipliers: rarityRecord(z.number().positive()),
    cosmetics: z
      .object({
        classColors: z.object({ warrior: hexColor, archer: hexColor, mage: hexColor }).strict(),
        tiers: rarityRecord(
          z
            .object({
              tint: z.number().min(0).max(1),
              glow: z.number().min(0).max(1),
              aura: z.number().int().min(0).max(3),
            })
            .strict(),
        ),
      })
      .strict(),
    /** Stun and slow on the boss last this share of their normal length. */
    bossStatusMultiplier: z.number().min(0).max(1),
    skills: z
      .object({
        cleave: skillTuningSchema,
        'shield-bash': skillTuningSchema,
        whirlwind: skillTuningSchema,
        'multi-shot': skillTuningSchema,
        'roll-back': skillTuningSchema,
        'arrow-rain': skillTuningSchema,
        fireball: skillTuningSchema,
        'frost-nova': skillTuningSchema,
        meteor: skillTuningSchema,
      })
      .strict(),
  })
  .strict()
  .superRefine((tuning, context) => {
    const kinds: Record<string, string> = {
      cleave: 'melee-area',
      'shield-bash': 'melee-area',
      whirlwind: 'pulses',
      'multi-shot': 'fan',
      'roll-back': 'roll-shot',
      'arrow-rain': 'pulses',
      fireball: 'bolt',
      'frost-nova': 'nova',
      meteor: 'pulses',
    };
    for (const [id, skill] of Object.entries(tuning.skills)) {
      if (kinds[id] !== skill.kind) {
        context.addIssue({ code: 'custom', message: `${id} must be a ${kinds[id] ?? '?'} skill` });
      }
    }
    const bash = tuning.skills['shield-bash'];
    if (bash.kind !== 'melee-area' || bash.stunTicks === undefined) {
      context.addIssue({
        code: 'custom',
        message: 'Shield Bash needs stunTicks (its effect is stun)',
      });
    }
    const order = ['common', 'rare', 'epic', 'legendary', 'mythical', 'unique'] as const;
    for (let index = 1; index < order.length; index += 1) {
      const now = order[index] as (typeof order)[number];
      const before = order[index - 1] as (typeof order)[number];
      if (tuning.rarityBonusMultipliers[now] <= tuning.rarityBonusMultipliers[before]) {
        context.addIssue({
          code: 'custom',
          message: 'class rarity multipliers must rise with each tier',
        });
      }
      const look = tuning.cosmetics.tiers[now];
      const below = tuning.cosmetics.tiers[before];
      if (look.tint + look.glow + look.aura <= below.tint + below.glow + below.aura) {
        context.addIssue({ code: 'custom', message: `${now} must look better than ${before}` });
      }
    }
  });

const classesSchema = z
  .object({
    multiThresholdChoice: z.literal('prompt'),
    classQuestRewardRarities: z.tuple([
      z.literal('legendary'),
      z.literal('mythical'),
      z.literal('unique'),
    ]),
    // Skill numbers are proposed (M6) and live under `tuning.skills`.
    skillNumbers: z.literal('proposed'),
    classlessSkills: z.tuple([
      classlessAttack('basic-melee-attack', 'Basic melee attack', 'melee'),
      classlessAttack('basic-ranged-attack', 'Basic ranged attack', 'ranged'),
      classlessAttack('basic-magic-attack', 'Basic magic attack', 'magic'),
      classlessDodge('dodge', 'Dodge'),
    ]),
    classes: z.tuple([
      classEntry(
        'warrior',
        'Warrior',
        z.object({ STR: z.literal(60), VIT: z.literal(40) }).strict(),
        z.tuple([
          baseSkill('cleave', 'Cleave', 'AoE'),
          baseSkill('shield-bash', 'Shield Bash', 'stun'),
          extraSkill('whirlwind', 'Whirlwind'),
        ]),
      ),
      classEntry(
        'archer',
        'Archer',
        z.object({ AGI: z.literal(60), DEX: z.literal(40) }).strict(),
        z.tuple([
          baseSkill('multi-shot', 'Multi-Shot'),
          baseSkill('roll-back', 'Roll Back', 'dodge + shot'),
          extraSkill('arrow-rain', 'Arrow Rain'),
        ]),
      ),
      classEntry(
        'mage',
        'Mage',
        z.object({ INT: z.literal(60), DEX: z.literal(40) }).strict(),
        z.tuple([
          baseSkill('fireball', 'Fireball'),
          baseSkill('frost-nova', 'Frost Nova', 'slow'),
          extraSkill('meteor', 'Meteor'),
        ]),
      ),
    ]),
    tuning: classTuningSchema,
  })
  .strict();

const rarityTier = (
  id: 'common' | 'rare' | 'epic' | 'legendary' | 'mythical' | 'unique',
  weight: number,
  percent: number,
  extraSkill: boolean,
) =>
  z
    .object({
      id: z.literal(id),
      weight: z.literal(weight),
      percent: z.literal(percent),
      extraSkill: z.literal(extraSkill),
    })
    .strict();

const raritySchema = z
  .object({
    weightScale: z.literal(10000),
    tiers: z.tuple([
      rarityTier('common', 5500, 55, false),
      rarityTier('rare', 2800, 28, false),
      rarityTier('epic', 1200, 12, false),
      rarityTier('legendary', 400, 4, true),
      rarityTier('mythical', 90, 0.9, true),
      rarityTier('unique', 10, 0.1, true),
    ]),
  })
  .strict()
  .superRefine((rarity, context) => {
    const sum = rarity.tiers.reduce((total, tier) => total + tier.weight, 0);
    if (sum !== rarity.weightScale) {
      context.addIssue({
        code: 'custom',
        message: `rarity weights sum to ${sum}, expected ${rarity.weightScale}`,
      });
    }
    for (const tier of rarity.tiers) {
      if (Math.round(tier.percent * 100) !== tier.weight) {
        context.addIssue({
          code: 'custom',
          message: `${tier.id} percent does not match its weight`,
        });
      }
    }
  });

const rulesSchema = z
  .object({
    desktopBrowsers: z.tuple([z.literal('chrome'), z.literal('firefox'), z.literal('edge')]),
    attackStyles: z.tuple([z.literal('melee'), z.literal('magic'), z.literal('ranged')]),
    death: z
      .object({
        respawn: z.literal('town'),
        losses: z.tuple([]),
      })
      .strict(),
    classChange: z
      .object({
        minRarity: z.literal('epic'),
        bossDropChanceOutOf10000: z.literal(500),
        guaranteedFromOneTimeTownQuest: z.literal(true),
        revertsToClassless: z.literal(true),
        keeps: z.tuple([
          z.literal('level'),
          z.literal('stats'),
          z.literal('gear'),
          z.literal('questProgress'),
        ]),
      })
      .strict(),
  })
  .strict();

const gearSchema = z
  .object({
    slots: z.tuple([
      z.literal('weapon'),
      z.literal('armour'),
      z.literal('helmet'),
      z.literal('boots'),
      z.literal('accessory'),
    ]),
    artifactSlot: z.literal('artifact'),
    artifactSeparateFrom: z.literal('accessory'),
    carryWeightEnforced: z.literal(false),
  })
  .strict();

const rewardKinds = z.tuple([z.literal('xp'), z.literal('gold'), z.literal('item')]);

const rarityIdSchema = z.enum(['common', 'rare', 'epic', 'legendary', 'mythical', 'unique']);

/** Standard quest rewards: XP, gold, and one item of a fixed slot and rarity. */
const questRewardsSchema = z
  .object({
    status: z.literal('proposed'),
    xp: z.number().int().positive(),
    gold: z.number().int().positive(),
    item: z
      .object({
        slot: z.enum(['weapon', 'armour', 'helmet', 'boots', 'accessory']),
        rarity: rarityIdSchema,
      })
      .strict(),
  })
  .strict();

const questText = {
  title: z.string().min(1),
  summary: z.string().min(1),
  rewards: questRewardsSchema,
};

const questObjectiveSchema = z
  .object({
    kind: z.enum(['kill', 'collect', 'dungeon']),
    target: z.string().min(1),
    count: z.number().int().positive().max(100),
  })
  .strict();

const questsSchema = z
  .object({
    npc: z.literal('town-quest-npc'),
    giver: z
      .object({
        name: z.string().min(1),
        status: z.literal('proposed'),
        talkRadius: z.number().positive(),
      })
      .strict(),
    herbs: z
      .object({
        status: z.literal('proposed'),
        name: z.string().min(1),
        gatherRadius: z.number().positive(),
        respawnTicks: z.number().int().positive(),
      })
      .strict(),
    quests: z.tuple([
      z
        .object({
          id: z.literal('example-slay-wolves'),
          kind: z.literal('kill'),
          target: z.literal('wolf'),
          count: z.literal(10),
          rewardKinds,
          example: z.literal(true),
          ...questText,
        })
        .strict(),
      z
        .object({
          id: z.literal('example-bring-herbs'),
          kind: z.literal('collect'),
          target: z.literal('herb'),
          count: z.literal(5),
          rewardKinds,
          example: z.literal(true),
          ...questText,
        })
        .strict(),
      z
        .object({
          id: z.literal('example-defeat-boss'),
          kind: z.literal('dungeon'),
          target: z.literal('dungeon-boss'),
          count: z.literal(1),
          rewardKinds,
          example: z.literal(true),
          ...questText,
        })
        .strict(),
      z
        .object({
          id: z.literal('special-class-quest'),
          kind: z.literal('class'),
          requiresClassless: z.literal(true),
          playerChoosesClass: z.literal(true),
          rewardRarities: z.tuple([
            z.literal('legendary'),
            z.literal('mythical'),
            z.literal('unique'),
          ]),
          enabled: z.literal(true),
          status: z.literal('proposed'),
          objective: questObjectiveSchema,
          title: z.string().min(1),
          summary: z.string().min(1),
          rewards: z
            .object({ xp: z.number().int().nonnegative(), gold: z.number().int().nonnegative() })
            .strict(),
        })
        .strict(),
      z
        .object({
          id: z.literal('class-change-town-quest'),
          kind: z.literal('town'),
          oneTime: z.literal(true),
          guaranteedReward: z.literal('class-change'),
          enabled: z.literal(true),
          status: z.literal('proposed'),
          objective: questObjectiveSchema,
          title: z.string().min(1),
          summary: z.string().min(1),
          rewards: z
            .object({
              xp: z.number().int().nonnegative(),
              gold: z.number().int().nonnegative(),
              /** The Class Change item's rarity. The approved floor is Epic. */
              itemRarity: z.enum(['epic', 'legendary', 'mythical', 'unique']),
            })
            .strict(),
        })
        .strict(),
      z
        .object({
          id: z.literal('mount-common-quest'),
          kind: z.literal('mount'),
          oneTime: z.literal(true),
          minLevel: z.number().int().positive(),
          status: z.literal('proposed'),
          objective: questObjectiveSchema,
          title: z.string().min(1),
          summary: z.string().min(1),
          rewards: z
            .object({
              xp: z.number().int().nonnegative(),
              gold: z.number().int().nonnegative(),
              mount: z.literal('common'),
            })
            .strict(),
        })
        .strict(),
    ]),
  })
  .strict();

const bossAttackSchema = z
  .object({
    damage: z.number().positive(),
    windupTicks: z.number().int().positive(),
    recoverTicks: z.number().int().nonnegative(),
    triggerRange: z.number().positive(),
    reach: z.number().nonnegative(),
    radius: z.number().positive(),
  })
  .strict();

const bossAttackId = z.enum(['cleave', 'slam', 'spikes']);

const bossSchema = z
  .object({
    status: z.literal('proposed'),
    id: z.literal('dungeon-boss'),
    name: z.string().min(1),
    zone: z.literal('dungeon'),
    hp: z.number().int().positive(),
    defence: z.number().nonnegative(),
    xp: z.number().int().nonnegative(),
    bodyRadius: z.number().positive(),
    moveSpeedPerTick: z.number().positive(),
    aggroRadius: z.number().positive(),
    leashRadius: z.number().positive(),
    respawnTicks: z.number().int().positive(),
    openingDelayTicks: z.number().int().nonnegative(),
    /** HP and damage grow with the player's level when a fight starts. Proposed. */
    levelScaling: z
      .object({
        status: z.literal('proposed'),
        hpPerLevel: z.number().nonnegative(),
        damagePerLevel: z.number().nonnegative(),
      })
      .strict(),
    phaseTwo: z
      .object({
        atHpFraction: z.number().gt(0).lt(1),
        roarTicks: z.number().int().nonnegative(),
        speedMultiplier: z.number().positive(),
        cooldownMultiplier: z.number().positive(),
        windupMultiplier: z.number().positive(),
      })
      .strict(),
    patterns: z
      .object({
        one: z.array(bossAttackId).min(1),
        two: z.array(bossAttackId).min(1),
      })
      .strict(),
    attacks: z
      .object({
        cleave: bossAttackSchema,
        slam: bossAttackSchema
          .extend({
            /** A second ring around the boss after the slam lands. Proposed. */
            aftershock: z
              .object({
                status: z.literal('proposed'),
                damage: z.number().positive(),
                delayTicks: z.number().int().positive(),
                radius: z.number().positive(),
              })
              .strict()
              .optional(),
          })
          .strict(),
        spikes: bossAttackSchema
          .omit({ reach: true })
          .extend({
            count: z.number().int().positive(),
            spread: z.number().nonnegative(),
          })
          .strict(),
      })
      .strict(),
    charge: z
      .object({
        damage: z.number().positive(),
        windupTicks: z.number().int().positive(),
        recoverTicks: z.number().int().nonnegative(),
        cooldownTicks: z.number().int().positive(),
        minRange: z.number().positive(),
        maxRange: z.number().positive(),
        laneRadius: z.number().positive(),
        overshoot: z.number().nonnegative(),
        lead: z.number().min(0).max(1.5),
        shockwave: z
          .object({
            damage: z.number().positive(),
            delayTicks: z.number().int().positive(),
            radius: z.number().positive(),
          })
          .strict(),
      })
      .strict()
      .refine((charge) => charge.maxRange > charge.minRange, {
        message: 'charge maxRange must be above minRange',
      }),
    volley: z
      .object({
        damage: z.number().positive(),
        windupTicks: z.number().int().positive(),
        intervalTicks: z.number().int().positive(),
        count: z.number().int().positive().max(8),
        radius: z.number().positive(),
        lead: z.number().min(0).max(1.5),
        minRange: z.number().positive(),
        maxRange: z.number().positive(),
        cooldownTicks: z.number().int().positive(),
        recoverTicks: z.number().int().nonnegative(),
      })
      .strict()
      .refine((volley) => volley.maxRange > volley.minRange, {
        message: 'volley maxRange must be above minRange',
      }),
    /** M9: extra boss HP and damage by best owned mount grade. Proposed. */
    mountGradeScaling: z
      .object({
        status: z.literal('proposed'),
        by: z.literal('best owned mount grade'),
        note: z.string().min(1),
      })
      .strict(),
  })
  .strict();

function mountGradeSchema(id: 'common' | 'rare' | 'epic' | 'legendary', name: string) {
  return z
    .object({
      id: z.literal(id),
      name: z.literal(name),
      /** Added to riding speed: 0.3 is +30%. */
      speedBonus: z.number().nonnegative().max(3),
      stats: z.partialRecord(statId, z.number().int().nonnegative()),
      /** Extra Cave Warden HP and damage for a player whose best mount is this grade. */
      bossScaling: z
        .object({ hp: z.number().nonnegative().max(2), damage: z.number().nonnegative().max(2) })
        .strict(),
    })
    .strict();
}

/** M9 animal mounts. Every number is proposed. */
const mountsSchema = z
  .object({
    status: z.literal('proposed'),
    grades: z.tuple([
      mountGradeSchema('common', 'Common'),
      mountGradeSchema('rare', 'Rare'),
      mountGradeSchema('epic', 'Epic'),
      mountGradeSchema('legendary', 'Legendary'),
    ]),
    /** Total move speed multiplier cap while riding (mount and Wind Charm together). */
    speedCapMultiplier: z.number().min(1).max(10),
    summonKey: z.literal('KeyM'),
    dungeon: z
      .object({
        status: z.literal('proposed'),
        autoDismountOnEnter: z.boolean(),
        allowSummonInside: z.boolean(),
      })
      .strict(),
  })
  .strict();

const artifactId = z.string().min(1);
const artifactName = z.string().min(1);

const artifactCatalogItem = z.discriminatedUnion('passive', [
  z
    .object({
      id: artifactId,
      name: artifactName,
      passive: z.literal('crit-chance'),
      critChanceBonus: z.number().positive(),
    })
    .strict(),
  z
    .object({
      id: artifactId,
      name: artifactName,
      passive: z.literal('heal-on-kill'),
      healOnKill: z.number().int().positive(),
    })
    .strict(),
  z
    .object({
      id: artifactId,
      name: artifactName,
      passive: z.literal('lifesteal'),
      lifesteal: z.number().positive().max(1),
    })
    .strict(),
  z
    .object({
      id: artifactId,
      name: artifactName,
      passive: z.literal('move-speed'),
      moveSpeedMultiplier: z.number().gt(1),
    })
    .strict(),
  z
    .object({
      id: artifactId,
      name: artifactName,
      passive: z.literal('crit-damage'),
      critMultiplierBonus: z.number().positive(),
    })
    .strict(),
]);

const artifactsSchema = z
  .object({
    examples: z.tuple([
      z
        .object({
          id: z.literal('example-crit-chance'),
          passive: z.literal('crit-chance'),
          critChanceBonus: z.literal(0.2),
        })
        .strict(),
      z
        .object({
          id: z.literal('example-heal-on-kill'),
          passive: z.literal('heal-on-kill'),
        })
        .strict(),
    ]),
    catalog: z
      .object({
        status: z.literal('proposed'),
        magnitude: z.literal('common'),
        items: z.array(artifactCatalogItem).min(3).max(5),
      })
      .strict(),
  })
  .strict();

const gearSlotSchema = z.enum(['weapon', 'armour', 'helmet', 'boots', 'accessory']);

const optionalStat = z.number().int().positive().optional();

const lootStatBlock = z
  .object({
    STR: optionalStat,
    AGI: optionalStat,
    INT: optionalStat,
    VIT: optionalStat,
    DEX: optionalStat,
    LUK: optionalStat,
  })
  .strict();

const rarityNumberTable = z
  .object({
    common: z.number().positive(),
    rare: z.number().positive(),
    epic: z.number().positive(),
    legendary: z.number().positive(),
    mythical: z.number().positive(),
    unique: z.number().positive(),
  })
  .strict();

const rarityCountTable = z
  .object({
    common: z.number().int().nonnegative(),
    rare: z.number().int().nonnegative(),
    epic: z.number().int().nonnegative(),
    legendary: z.number().int().nonnegative(),
    mythical: z.number().int().nonnegative(),
    unique: z.number().int().nonnegative(),
  })
  .strict();

const rarityColorTable = z
  .object({
    common: z.string().regex(/^#[0-9a-fA-F]{6}$/),
    rare: z.string().regex(/^#[0-9a-fA-F]{6}$/),
    epic: z.string().regex(/^#[0-9a-fA-F]{6}$/),
    legendary: z.string().regex(/^#[0-9a-fA-F]{6}$/),
    mythical: z.string().regex(/^#[0-9a-fA-F]{6}$/),
    unique: z.string().regex(/^#[0-9a-fA-F]{6}$/),
  })
  .strict();

const dropEntrySchema = z
  .object({
    chance: z.number().gt(0).lte(1),
    bases: z.array(z.string().min(1)).min(1),
  })
  .strict();

const lootSchema = z
  .object({
    status: z.literal('proposed'),
    inventoryCapacity: z.number().int().positive(),
    pickupRadius: z.number().positive(),
    pickupMode: z.literal('walk-over'),
    dropOffset: z.number().positive(),
    groundLabelMinRarity: z.literal('legendary'),
    confirmDiscardMinRarity: z.literal('epic'),
    dropLifetimeTicks: z.number().int().positive(),
    lukBaseline: z.number().int().nonnegative(),
    lukDropChancePerPoint: z.number().nonnegative(),
    lukRarityShiftPerPoint: z.number().nonnegative(),
    affixAmount: z.number().int().positive(),
    artifactDropChance: z.number().min(0).max(1),
    affixStats: z.array(z.enum(['STR', 'AGI', 'INT', 'VIT', 'DEX', 'LUK'])).min(1),
    rarityMultipliers: rarityNumberTable,
    affixLines: rarityCountTable,
    colors: rarityColorTable,
    bases: z
      .array(
        z
          .object({
            id: z.string().min(1),
            name: z.string().min(1),
            slot: gearSlotSchema,
            stats: lootStatBlock,
          })
          .strict(),
      )
      .min(1),
    drops: z
      .object({
        wolf: dropEntrySchema,
        boar: dropEntrySchema,
        bandit: dropEntrySchema,
        slime: dropEntrySchema,
      })
      .strict(),
    bossLoot: z
      .object({
        status: z.literal('proposed'),
        'dungeon-boss': z
          .object({
            items: z.number().int().positive().max(6),
            minRarity: rarityIdSchema,
            artifactChance: z.number().min(0).max(1),
            bases: z.array(z.string().min(1)).min(1),
          })
          .strict(),
      })
      .strict(),
    classChange: z
      .object({
        id: z.literal('class-change'),
        name: z.string().min(1),
        enabled: z.literal(true),
        minRarity: z.literal('epic'),
        /** Approved exclusion: ordinary monsters never drop it. */
        monsterDrops: z.literal(false),
        note: z.string().min(1),
      })
      .strict(),
  })
  .strict();

const controlsSchema = z
  .object({
    move: z.tuple([z.literal('KeyW'), z.literal('KeyA'), z.literal('KeyS'), z.literal('KeyD')]),
    aim: z.literal('mouse'),
    basicAttack: z.literal('MouseLeft'),
    switchStyle: z.tuple([z.literal('Digit1'), z.literal('Digit2'), z.literal('Digit3')]),
    dodge: z.literal('Space'),
    inventory: z.literal('KeyI'),
    questLog: z.literal('KeyL'),
    interact: z.literal('KeyE'),
    close: z.literal('Escape'),
    skillHotkeys: z
      .object({
        status: z.literal('proposed'),
        keys: z.tuple([z.literal('KeyQ'), z.literal('KeyF'), z.literal('KeyR')]),
      })
      .strict(),
  })
  .strict();

const positiveNumber = z.number().positive();
const positiveInt = z.number().int().positive();
const nonnegativeNumber = z.number().nonnegative();

const meleeAttackSchema = z
  .object({
    id: z.literal('basic-melee-attack'),
    baseDamage: positiveNumber,
    stat: z.literal('STR'),
    statScale: positiveNumber,
    cooldownTicks: positiveInt,
    reach: positiveNumber,
    radius: positiveNumber,
  })
  .strict();

function boltAttackSchema(id: 'basic-magic-attack' | 'basic-ranged-attack', stat: 'INT' | 'AGI') {
  return z
    .object({
      id: z.literal(id),
      baseDamage: positiveNumber,
      stat: z.literal(stat),
      statScale: positiveNumber,
      cooldownTicks: positiveInt,
      speedPerTick: positiveNumber,
      radius: positiveNumber,
      splashRadius: nonnegativeNumber,
      range: positiveNumber,
      lifetimeTicks: positiveInt,
    })
    .strict();
}

const combatSchema = z
  .object({
    status: z.literal('proposed'),
    minDamage: positiveInt,
    hurtFlashTicks: positiveInt,
    feedbackTicks: positiveInt,
    homeArrive: positiveNumber,
    critChancePerLuk: nonnegativeNumber,
    critMultiplier: positiveNumber,
    player: z
      .object({
        maxHpBase: positiveNumber,
        maxHpPerVit: positiveNumber,
        defencePerVit: nonnegativeNumber,
        healOnKill: nonnegativeNumber,
        gearHealCap: z
          .object({
            status: z.literal('proposed'),
            periodTicks: positiveInt,
            maxHpFraction: z.number().positive().max(1),
          })
          .strict(),
        /** Mana from INT (spec: "INT: magic damage and mana"). Proposed. */
        mana: z
          .object({
            status: z.literal('proposed'),
            base: nonnegativeNumber,
            perInt: positiveNumber,
            regenPerSecond: nonnegativeNumber,
            regenPerIntPerSecond: nonnegativeNumber,
          })
          .strict(),
      })
      .strict(),
    attacks: z
      .object({
        melee: meleeAttackSchema,
        magic: boltAttackSchema('basic-magic-attack', 'INT'),
        ranged: boltAttackSchema('basic-ranged-attack', 'AGI'),
        dodge: z
          .object({
            id: z.literal('dodge'),
            cooldownTicks: positiveInt,
            distance: positiveNumber,
            iframeTicks: positiveInt,
          })
          .strict(),
      })
      .strict(),
  })
  .strict();

function monsterSchema(id: 'wolf' | 'boar' | 'bandit' | 'slime', name: string) {
  return z
    .object({
      id: z.literal(id),
      name: z.literal(name),
      hp: positiveInt,
      damage: positiveNumber,
      defence: nonnegativeNumber,
      attackRange: positiveNumber,
      attackCooldownTicks: positiveInt,
      aggroRadius: positiveNumber,
      leashRadius: positiveNumber,
      moveSpeedPerTick: positiveNumber,
      bodyRadius: positiveNumber,
      respawnTicks: positiveInt,
      count: positiveInt,
      xp: z.number().int().nonnegative(),
    })
    .strict();
}

const monstersSchema = z
  .object({
    status: z.literal('proposed'),
    spawnSalt: z.number().int().nonnegative(),
    spawnGridStep: positiveNumber,
    attackWindupTicks: positiveInt,
    types: z.tuple([
      monsterSchema('wolf', 'Wolf'),
      monsterSchema('boar', 'Boar'),
      monsterSchema('bandit', 'Bandit'),
      monsterSchema('slime', 'Slime'),
    ]),
  })
  .strict();

const savePolicySchema = z
  .object({
    status: z.literal('proposed'),
    backend: z.literal('indexeddb'),
    slots: z.literal(3),
    autosaveIntervalSeconds: z.literal(30),
    autosaveOn: z.tuple([
      z.literal('key-event'),
      z.literal('interval'),
      z.literal('tab-hidden'),
      z.literal('tab-close'),
    ]),
    titleScreen: z.tuple([z.literal('continue'), z.literal('new-game')]),
    newGameOverwriteConfirm: z.literal(true),
    exportImport: z.literal(true),
    disclosures: z.tuple([
      z.literal('Saves can be edited by a determined user.'),
      z.literal('Saves are lost if site or browser data is cleared.'),
    ]),
  })
  .strict();

const worldSchema = z
  .object({
    moveSpeedPerTick: z.literal(0.15),
    playerRadius: z.literal(0.28),
    transitionLockTicks: z.literal(15),
    zones: z.tuple([
      z
        .object({
          id: z.literal('town'),
          role: z.literal('starter-town'),
          features: z.tuple([z.literal('quest-npc')]),
          map: z.literal('maps/town.tmj'),
        })
        .strict(),
      z
        .object({
          id: z.literal('overworld'),
          role: z.literal('open-zone'),
          monsterTypeCount: z
            .object({
              min: z.literal(3),
              max: z.literal(4),
            })
            .strict(),
          map: z.literal('maps/overworld.tmj'),
        })
        .strict(),
      z
        .object({
          id: z.literal('dungeon'),
          role: z.literal('dungeon'),
          features: z.tuple([z.literal('end-boss')]),
          map: z.literal('maps/dungeon.tmj'),
        })
        .strict(),

      z
        .object({
          id: z.literal('wilds'),
          role: z.literal('open-zone'),
          status: z.literal('proposed'),
          map: z.literal('maps/wilds.tmj'),
        })
        .strict(),
      z
        .object({
          id: z.literal('hidden-dungeon'),
          role: z.literal('dungeon'),
          status: z.literal('proposed'),
          map: z.literal('maps/hidden-dungeon.tmj'),
        })
        .strict(),
    ]),
  })
  .strict();

const statsSchema = z
  .object({
    stats: z.tuple([
      statDefinition.extend({ id: z.literal('STR') }),
      statDefinition.extend({ id: z.literal('AGI') }),
      statDefinition.extend({ id: z.literal('INT') }),
      statDefinition.extend({ id: z.literal('VIT') }),
      statDefinition.extend({ id: z.literal('DEX') }),
      statDefinition.extend({ id: z.literal('LUK') }),
    ]),
  })
  .strict();

const hiddenCount = z.number().int().positive();
const hiddenTier = z
  .object({
    id: z.enum(['common', 'rare', 'epic', 'legendary', 'mythical', 'unique']),
    weight: z.number().int().positive(),
    percent: z.number().positive(),
  })
  .strict();

/** M10 hidden dungeon. Every number is proposed. */
const hiddenDungeonSchema = z
  .object({
    status: z.literal('proposed'),
    zone: z
      .object({
        id: z.literal('hidden-dungeon'),
        name: z.string().min(1),
        width: z.number().int().positive(),
        height: z.number().int().positive(),
      })
      .strict(),
    entrance: z
      .object({
        fromZone: z.literal('wilds'),
        siteMarker: z.literal('hidden-dungeon-site'),
        interactRadius: z.number().positive(),
        clueRadius: z.number().positive(),
        clue: z.string().min(1),
      })
      .strict(),
    monsters: z
      .object({
        hpMultiplier: z.number().positive(),
        damageMultiplier: z.number().positive(),
        defenceBonus: z.number().nonnegative(),
        counts: z
          .object({ slime: hiddenCount, wolf: hiddenCount, bandit: hiddenCount, boar: hiddenCount })
          .strict(),
      })
      .strict(),
    rarity: z.array(hiddenTier).length(6),
    mountDrops: z
      .object({
        chanceScale: z.number().int().positive(),
        requiresExistingMount: z.boolean(),
        effectTicks: z.number().int().positive(),
        grades: z
          .array(
            z
              .object({
                grade: z.enum(['rare', 'epic', 'legendary']),
                chance: z.number().int().nonnegative(),
                duplicateGold: z.number().int().nonnegative(),
              })
              .strict(),
          )
          .min(1),
      })
      .strict(),
  })
  .strict()
  .superRefine((hidden, context) => {
    const ids = new Set(hidden.rarity.map((tier) => tier.id));
    const sum = hidden.rarity.reduce((total, tier) => total + tier.weight, 0);
    if (
      ids.size !== 6 ||
      sum !== 10000 ||
      hidden.rarity.some((tier) => Math.round(tier.percent * 100) !== tier.weight)
    ) {
      context.addIssue({ code: 'custom', message: 'hidden dungeon rarity table is invalid' });
    }
    const drops = hidden.mountDrops.grades;
    if (
      new Set(drops.map((drop) => drop.grade)).size !== drops.length ||
      drops.reduce((total, drop) => total + drop.chance, 0) > hidden.mountDrops.chanceScale
    ) {
      context.addIssue({ code: 'custom', message: 'hidden dungeon mount drops are invalid' });
    }
  });

export const contentSchema = z
  .object({
    progression: progressionSchema,
    stats: statsSchema,
    classes: classesSchema,
    rarity: raritySchema,
    rules: rulesSchema,
    gear: gearSchema,
    artifacts: artifactsSchema,
    loot: lootSchema,
    quests: questsSchema,
    boss: bossSchema,
    controls: controlsSchema,
    savePolicy: savePolicySchema,
    world: worldSchema,
    combat: combatSchema,
    monsters: monstersSchema,
    mounts: mountsSchema,
    hiddenDungeon: hiddenDungeonSchema.optional(),
  })
  .strict()
  .superRefine((content, context) => {
    const multipliers = content.loot.rarityMultipliers;
    const multiplierOrder = [
      multipliers.common,
      multipliers.rare,
      multipliers.epic,
      multipliers.legendary,
      multipliers.mythical,
      multipliers.unique,
    ];
    for (let index = 1; index < multiplierOrder.length; index += 1) {
      if ((multiplierOrder[index] ?? 0) <= (multiplierOrder[index - 1] ?? 0)) {
        context.addIssue({
          code: 'custom',
          message: 'rarity stat multipliers must rise with each tier',
        });
      }
    }
    const lines = content.loot.affixLines;
    const lineOrder = [
      lines.common,
      lines.rare,
      lines.epic,
      lines.legendary,
      lines.mythical,
      lines.unique,
    ];
    for (let index = 1; index < lineOrder.length; index += 1) {
      if ((lineOrder[index] ?? 0) < (lineOrder[index - 1] ?? 0)) {
        context.addIssue({
          code: 'custom',
          message: 'affix lines must not fall as rarity rises',
        });
      }
    }
    if (content.loot.dropOffset <= content.loot.pickupRadius) {
      context.addIssue({
        code: 'custom',
        message: 'a dropped item must land outside the pickup radius',
      });
    }
    const baseIds = new Set<string>();
    const slots = new Set<string>();
    for (const base of content.loot.bases) {
      if (base.id === content.loot.classChange.id) {
        context.addIssue({ code: 'custom', message: 'class change is not a gear base' });
      }
      if (baseIds.has(base.id)) {
        context.addIssue({ code: 'custom', message: `duplicate item base ${base.id}` });
      }
      baseIds.add(base.id);
      slots.add(base.slot);
      if (Object.values(base.stats).every((value) => value === undefined)) {
        context.addIssue({ code: 'custom', message: `${base.id} has no stats` });
      }
    }
    for (const slot of ['weapon', 'armour', 'helmet', 'boots', 'accessory']) {
      if (!slots.has(slot)) {
        context.addIssue({ code: 'custom', message: `no item base for ${slot}` });
      }
    }
    // The boss must notice anything that can hit it: its aggro covers the
    // player's longest reach (attack range plus hit radius, splash, and the
    // boss's own body), and the leash is longer than the aggro.
    const attacks = content.combat.attacks;
    const playerReach = Math.max(
      attacks.ranged.range + attacks.ranged.radius + attacks.ranged.splashRadius,
      attacks.magic.range + attacks.magic.radius + attacks.magic.splashRadius,
    );
    if (content.boss.aggroRadius < playerReach + content.boss.bodyRadius) {
      context.addIssue({
        code: 'custom',
        message: `boss aggro ${content.boss.aggroRadius} is shorter than the player's reach ${(
          playerReach + content.boss.bodyRadius
        ).toFixed(2)}`,
      });
    }
    if (content.boss.leashRadius <= content.boss.aggroRadius) {
      context.addIssue({ code: 'custom', message: 'boss leash must be longer than its aggro' });
    }
    for (const baseId of content.loot.bossLoot['dungeon-boss'].bases) {
      if (!baseIds.has(baseId)) {
        context.addIssue({ code: 'custom', message: `the boss drops unknown base ${baseId}` });
      }
    }
    for (const [monsterId, table] of Object.entries(content.loot.drops)) {
      for (const baseId of table.bases) {
        if (!baseIds.has(baseId)) {
          context.addIssue({
            code: 'custom',
            message: `${monsterId} drops unknown base ${baseId}`,
          });
        }
      }
    }
    const catalogIds = new Set<string>();
    let critExample = false;
    let healExample = false;
    for (const item of content.artifacts.catalog.items) {
      if (item.id === content.loot.classChange.id) {
        context.addIssue({ code: 'custom', message: 'class change is not an artifact' });
      }
      if (catalogIds.has(item.id)) {
        context.addIssue({ code: 'custom', message: `duplicate artifact ${item.id}` });
      }
      catalogIds.add(item.id);
      if (item.passive === 'crit-chance' && item.critChanceBonus === 0.2) critExample = true;
      if (item.passive === 'heal-on-kill') healExample = true;
    }
    if (!critExample) {
      context.addIssue({
        code: 'custom',
        message: 'the catalog needs the +20% crit chance passive',
      });
    }
    if (!healExample) {
      context.addIssue({
        code: 'custom',
        message: 'the catalog needs a heal-on-kill passive',
      });
    }
    const monsterIds = new Set<string>(content.monsters.types.map((monster) => monster.id));
    for (const quest of content.quests.quests) {
      if (quest.kind !== 'class' && quest.kind !== 'town') continue;
      const { kind, target } = quest.objective;
      const known =
        kind === 'kill'
          ? monsterIds.has(target)
          : kind === 'dungeon'
            ? target === content.boss.id
            : target === 'herb';
      if (!known) {
        context.addIssue({ code: 'custom', message: `${quest.id} targets unknown ${target}` });
      }
    }
  });

export type ContentFileBundle = z.infer<typeof contentSchema>;
