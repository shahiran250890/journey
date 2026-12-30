# Proposed combat numbers

These values are not signed off. They live in `content/combat.json` and `content/monsters.json` with `"status": "proposed"`. Zod checks the shape. Change the JSON to tune them; the simulation does not hard-code the amounts, cooldowns, or monster stats.

The player starts at 10 in every stat. Damage before defence is `base + stat × scale`. A critical hit (roll under `LUK × critChancePerLuk`) multiplies that total by `critMultiplier`. Final damage is `max(minDamage, round(scaled − defence))`. Max HP is `round(maxHpBase + VIT × maxHpPerVit)`. Defence is `VIT × defencePerVit`. At the starting stats that is **120 HP**, **4 defence**, and a **4%** crit chance.

DEX is still not a combat coefficient. The spec says it governs accuracy, crit damage, and cast speed, and it does not give amounts. Accuracy stays geometric: a swing or bolt hits when it touches a body. Crit damage stays the flat `critMultiplier` (1.5). Cast speed stays the attack's own cooldown. Inventing a DEX scale would change the balance numbers above, so it is left off. AGI does not change attack speed or dodge distance, and INT does not grant a mana pool. Those are named in the spec and are not in the combat formulas. Class skill damage stays off `content/classes.json` (`skillNumbers` is still `unagreed`).

| Key                                          |                      Value | Why                                                                         |
| -------------------------------------------- | -------------------------: | --------------------------------------------------------------------------- |
| Melee base / STR scale                       |                    6 / 0.8 | 14 damage at STR 10. A wolf dies in 3 hits.                                 |
| Melee cooldown                               |            10 ticks (0.5s) | Fast enough to kite, slow enough that a miss matters.                       |
| Melee reach / radius                         |                 0.8 / 0.48 | A body in front of the player, not a screen-wide arc.                       |
| Ranged base / AGI scale                      |                    4 / 0.6 | 10 damage at AGI 10, weaker than melee so the bow is the safe option.       |
| Ranged cooldown                              |            12 ticks (0.6s) | Slightly slower than melee.                                                 |
| Ranged speed / radius / range / life         |         0.5 / 0.2 / 9 / 20 | Crosses the camp before it expires. No splash.                              |
| Magic base / INT scale                       |                    8 / 0.7 | 15 damage at INT 10, the hardest basic hit.                                 |
| Magic cooldown                               |            16 ticks (0.8s) | The slow basic attack.                                                      |
| Magic speed / radius / splash / range / life | 0.38 / 0.34 / 0.9 / 8 / 24 | Slower bolt that splashes nearby bodies.                                    |
| Dodge cooldown / distance / i-frames         |  24 ticks / 1.7 / 10 ticks | 1.2s between dodges, about half a second of immunity, one wolf swing.       |
| Heal on kill                                 |                         14 | A slime that nicked you pays for itself. A bandit pack still outdamages it. |
| Crit chance per LUK / multiplier             |                0.004 / 1.5 | 4% at LUK 10, so fights stay readable and the seeded roll is testable.      |
| Minimum damage                               |                          1 | Defence cannot reduce a hit to zero.                                        |
| Hurt flash / floating text                   |               6 / 24 ticks | Long enough to see, short enough not to pile up.                            |
| Home arrive                                  |                        0.4 | A returning monster idles once it is this close to its spawn.               |

Monster defence is subtracted from the player's hit. Player defence (4) is subtracted from the monster's hit. Time to kill assumes the player only uses melee and does not crit.

| Monster |  HP | Damage | Defence | Player hits to kill | Hit taken | Attack every | Speed | Aggro / leash | Count | Respawn |  XP |
| ------- | --: | -----: | ------: | ------------------: | --------: | -----------: | ----: | ------------- | ----: | ------: | --: |
| Wolf    |  36 |      9 |       0 |         3 (14 each) |         5 |         0.9s | 0.125 | 4.5 / 8       |     3 |      8s |   8 |
| Boar    |  72 |     16 |       3 |         7 (11 each) |        12 |         1.4s |  0.09 | 3.6 / 7.5     |     2 |     11s |  14 |
| Bandit  |  52 |     13 |       2 |         5 (12 each) |         9 |         1.0s |  0.11 | 5.2 / 9       |     2 |     13s |  16 |
| Slime   |  22 |      6 |       0 |         2 (14 each) |         2 |         1.2s | 0.065 | 3.2 / 6       |     4 |      6s |   5 |

Wolves are the pack. One is a short fight; three will kill a player who stands still. Boars are slow and thick. Bandits are the dangerous camp: two of them outpace heal-on-kill. Slimes are the introduction, and killing one heals more than it dealt. Respawn times are short so a cleared camp fills back in while you walk to the next one. A kill adds that XP toward the next level. The curve is below.

Body radii are 0.26 (wolf), 0.32 (boar), 0.28 (bandit), and 0.30 (slime). Attack range is center to center, a little past the two bodies touching. Camps place `count` monsters on open cells with `spawnGridStep` 0.5 and a separate RNG stream (`spawnSalt` 17) so crit rolls do not depend on how the camp was filled.

Monster attacks wind up for `attackWindupTicks` (6 ticks, 0.3 seconds at 20 Hz) before the hit is checked. The monster flashes and a ring marks the ground during that windup. Dodging, or leaving attack range, during the windup avoids the hit. Walking back on the leash refills the monster to full HP. Damage, cooldowns, and the other numbers in the tables above are unchanged.

## Proposed progression numbers

These live in `content/progression.json` with `"status": "proposed"`. The +2 to every stat, the 5 free points, and the 20% growth ratio were already the working rules. What this adds is the absolute XP for level 2, the level cap, and a HP refill on level-up. The spec leaves the first number open and says there is no cap unless balancing needs one. Zod checks the shape. Change the JSON to retune; the simulation does not hard-code the amounts.

Level 2 costs **100 XP**. One pass of every overworld camp is 104 XP: slimes 4×5 = 20, wolves 3×8 = 24, boars 2×14 = 28, bandits 2×16 = 32. Walking out of town and clearing those four camps once is a few minutes, so the first level-up lands as that tour finishes. A slime camp is 20 XP per clear and respawns in 6 seconds, so five clears at that one camp also reach 100 XP. Each later level rounds to about 20% more than the previous whole number (`round(previous × 1.2)`), which keeps the bar in integers.

The cap is **20**. Automatic growth is +2, so at level 20 every stat is 48 before free points (10 + 2×19). The working class thresholds are 60 in the primary stat, which time alone never reaches. Free points stay the way to specialise. The spec's "no cap" would eventually hand every threshold to every stat the way the old +10 rule did, only later. Past the cap, further XP is kept and does not add stats.

Level-up refills HP to the new maximum. The spec does not say. The alternative was to keep the wounded value and only grow the maximum, which hides the VIT gain inside a bar that just got longer. Refill makes the level-up readable. Spending a free point, including VIT, does not refill: current HP stays, and the maximum moves. Confirm is final. There is no respec.

XP to reach the next level. Level 20 is the cap, so it has no next level. Reaching level 20 takes 15,533 XP in total.

| Level | XP to next |
| ----: | ---------: |
|     1 |        100 |
|     2 |        120 |
|     3 |        144 |
|     4 |        173 |
|     5 |        208 |
|     6 |        250 |
|     7 |        300 |
|     8 |        360 |
|     9 |        432 |
|    10 |        518 |
|    11 |        622 |
|    12 |        746 |
|    13 |        895 |
|    14 |       1074 |
|    15 |       1289 |
|    16 |       1547 |
|    17 |       1856 |
|    18 |       2227 |
|    19 |       2672 |
|    20 |          — |

## Proposed loot numbers

These live in `content/loot.json` and the artifact catalog in `content/artifacts.json`, both with `"status": "proposed"`. The rarity weights in `content/rarity.json` are the approved odds and are not changed. Combat, monster, and progression numbers are not changed either. Zod checks the shape. A higher tier's stat multiplier is strictly larger than the tier below it, and every shipped base item's rounded base-stat total rises with that multiplier.

The bag holds **20** items. Equipped gear does not use a bag slot. One clear of the overworld is about four drops (see the chances below), so the bag fills after several camps and the player has to equip or drop something. There is no vendor in this milestone.

Rarity multiplies an item's base stats, then the result is rounded, and a line of at least 1 is kept. Affixes are extra +1 lines rolled from the six stats. They are gravy: the base line is what makes the next tier stronger even when an affix roll is unlucky. A common Iron Sword is +4 STR (melee 14 becomes about 17, so a wolf still takes three hits, two if one crits). A unique one is +11 STR before affixes. That is a two-hit wolf at level 1, not a one-shot, which is the chase without deleting the camps.

| Tier      | Stat multiplier | Affix lines |
| --------- | --------------: | ----------: |
| Common    |               1 |           0 |
| Rare      |            1.25 |           1 |
| Epic      |            1.55 |           2 |
| Legendary |             1.9 |           3 |
| Mythical  |             2.3 |           4 |
| Unique    |            2.75 |           5 |

Drop chance in the table is the chance at LUK 10, the level-1 stat. Each point of LUK above 10 adds 0.5 percentage points, then the debug drop-rate multiplier is applied, and the result is capped at 100%. LUK does not change the approved rarity weights at 10. Above that, each point moves 0.15% of the weight scale off Common and onto the higher tiers in proportion to their approved weights. The approved table itself stays in `content/rarity.json`.

| Monster | Drop chance at LUK 10 | What it can drop                                 |
| ------- | --------------------: | ------------------------------------------------ |
| Slime   |                   22% | Iron Helm, Trail Boots, Lucky Charm              |
| Wolf    |                   35% | Iron Sword, Trail Boots, Lucky Charm             |
| Boar    |                   45% | Leather Coat, Iron Helm, Oak Bow                 |
| Bandit  |                   55% | Ash Staff, Iron Sword, Leather Coat, Lucky Charm |

Eight percent of successful drops are an artifact instead of a piece from that table. Artifacts are not in the gear tables.

| Base         | Slot      | Stats at Common |
| ------------ | --------- | --------------- |
| Iron Sword   | weapon    | STR 4           |
| Oak Bow      | weapon    | AGI 4           |
| Ash Staff    | weapon    | INT 4           |
| Leather Coat | armour    | VIT 3           |
| Iron Helm    | helmet    | VIT 2, INT 1    |
| Trail Boots  | boots     | AGI 2, DEX 1    |
| Lucky Charm  | accessory | LUK 2, DEX 1    |

Pickup is walk-over, inside 0.5 tiles. A discarded item is placed up to 1.3 tiles along the facing so it does not fall straight back into the bag. It stops short of any wall on the way, so it always lands where you can walk to it. If the facing is blocked closer than the pickup range, the drop turns away from the wall, and if you are boxed in on every side the item stays in the bag with "No room to drop that here". Monster drops that would land inside a blocker move to the nearest open point. Ground loot lasts 2400 ticks (two minutes) and is not written into the save. Legendary, Mythical, and Unique drops draw a coloured beam and a name. Epic and above ask before a drop from the bag.

Artifacts use their own slot, separate from the accessory. The catalog stores the Common magnitude. Gear multipliers scale a flat passive. Move speed scales only the bonus above 1, so a Unique Wind Charm is +33% rather than nearly three times as fast. Only the equipped artifact is active. A killing blow can heal from both the existing heal-on-kill (14, unchanged) and Grave Sip, and Glass Fang then leeches the damage actually dealt.

| Artifact     | Passive at Common             | Why                                                                                                            |
| ------------ | ----------------------------- | -------------------------------------------------------------------------------------------------------------- |
| Hunter's Eye | +20% crit chance              | The spec's example. The 0.2 was already on the example record.                                                 |
| Grave Sip    | Heal 8 on kill                | The spec's other example, which had no amount. 8 is a small top-up on the existing 14, not a second full heal. |
| Glass Fang   | Lifesteal 12% of damage dealt | A 14-damage hit returns 1. It matters when you are trading, and it does not replace positioning.               |
| Wind Charm   | Move speed +12%               | Enough to feel in a kite, not enough to walk out of a wolf's range in one tick.                                |
| Keen Edge    | Crit damage +0.25             | The 1.5 crit multiplier becomes 1.75 at Common. It is the other half of chasing crit.                          |

Class Change is recorded on the loot file with `"enabled": true` (since M6; it was `false` in M5). Monster drops never roll it (`"monsterDrops": false`). It comes from the Cave Warden (5% chance, Epic or above, set in `content/rules.json`) and from the one-time town quest.

## Gear heal cap (proposed, M4 follow-up)

Stored as `player.gearHealCap` in `content/combat.json`, `"status": "proposed"`.

Healing from gear (Glass Fang lifesteal plus the Grave Sip heal-on-kill bonus) is capped at **10% of max HP per second** (`maxHpFraction: 0.1`, `periodTicks: 20`). The base heal on kill of 14 is not part of the cap and is unchanged.

Why: a Unique Grave Sip heals 36 per kill (14 base plus 22) and a Unique Glass Fang returns 33% of damage dealt. On a slime camp that is close to unkillable at level 1. With the cap, a 120 HP character gets at most 12 HP a second from gear, on top of the 14 per kill. Gear healing still matters when you trade hits, and it grows with max HP, but it cannot outrun a camp by itself. Raise `maxHpFraction` to loosen it, or shorten `periodTicks` to let it refill faster.

## Gear limits on saves

A save is clamped into these bounds on load rather than thrown away, and the worn-gear totals are clamped again (`GEAR_LIMITS` in `src/core/loot/types.ts`). They are guard rails, well outside anything the drop tables roll.

| Value                           | Bound                                           |
| ------------------------------- | ----------------------------------------------- |
| Move speed multiplier           | 0.5 to 2                                        |
| Crit chance bonus               | 0 to 1 (total crit chance is capped at 100%)    |
| Crit damage bonus               | 0 to 5                                          |
| Lifesteal                       | 0 to 1                                          |
| Heal-on-kill bonus              | 0 to 500                                        |
| Item stat line amount           | 1 to 100                                        |
| Stat lines per item             | at most 16 (more is rejected)                   |
| Saved items                     | at most 256 (more is rejected)                  |
| Bag on restore                  | trimmed to its 20 capacity; worn items are kept |
| Debug drop-rate multiplier (UI) | clamped to 0 to 1000 with a note                |

## Proposed quest and boss numbers (Milestone 5)

None of these are signed off. They live in `content/boss.json`, `content/quests.json`, and the `bossLoot` block of `content/loot.json`, each marked `"status": "proposed"`. Zod checks the shape. The sim reads them from content; nothing is hard-coded. Times are at 20 ticks per second.

### Cave Warden (`content/boss.json`)

| Key                        |                        Value | Why                                                                                                                                                                                                   |
| -------------------------- | ---------------------------: | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| HP / defence               |                      700 / 4 | 34 s of non-stop melee at level 1, 16 s at level 3 (measured; table below).                                                                                                                           |
| XP on kill                 |                          150 | Roughly a level at the start; the quest pays more on top.                                                                                                                                             |
| Body radius / move speed   |                 0.6 / 0.07/t | Big and slow: half the player's speed, so stepping out of a circle always works.                                                                                                                      |
| Aggro / leash radius       |                  10.0 / 11.5 | M5 QA fix (was 5.5 / 8). Aggro covers the player's longest reach, 9.84 (magic 8 + 0.34 + 0.9 splash + 0.6 boss body; ranged is 9.8). The leash ends at the corridor mouth; the entry hall is past it. |
| Opening delay              |               20 ticks (1 s) | Time to read the first telegraph after it wakes.                                                                                                                                                      |
| Respawn                    |            1200 ticks (60 s) | Counts only while the player is outside the dungeon; it never pops back mid-room.                                                                                                                     |
| Phase two at               |                       50% HP | One-way. A roar of 24 ticks (1.2 s) opens it; no attack lands during the roar.                                                                                                                        |
| Phase two speed / recovery |                 ×1.3 / ×0.75 | Faster to close, shorter pauses between attacks.                                                                                                                                                      |
| Phase two windups          |                        ×0.85 | Still readable: the shortest windup is 14 ticks (0.7 s).                                                                                                                                              |
| Pattern, phase one         |         cleave, cleave, slam | Two quick swings, then a big ring.                                                                                                                                                                    |
| Pattern, phase two         | cleave, spikes, slam, spikes | Spikes punish standing still at range.                                                                                                                                                                |

| Attack | Damage | Windup (P1) | Recover | Trigger range | Shape                                                                        |
| ------ | -----: | ----------: | ------: | ------------: | ---------------------------------------------------------------------------- |
| Cleave |     24 |    16 ticks |      14 |           1.7 | Circle r 1.1, centred 1 tile in front of the boss.                           |
| Slam   |     32 |    26 ticks |      20 |           2.2 | Circle r 2.4 around the boss.                                                |
| Spikes |     20 |    22 ticks |      16 |           7.0 | Three circles r 0.9: one on the player, two seeded within 1.5 of the player. |

Every attack marks its circle on the floor when the windup starts and deals damage when the windup ends, only to a player still inside it. Player defence and dodge i-frames apply as for monsters. At 120 HP and 4 defence, a cleave takes 20 and a slam 28: five or six mistakes kill.

Death rules: the player respawns in town at full HP with nothing lost (as in M3). The boss resets to full HP, phase one, idle, when the player dies, leaves the dungeon, or runs past the leash.

#### Waking, the leash, and cheese (M5 QA fix)

- **Any damage wakes the boss** and makes it engage, whatever the distance. A content check (`src/core/content/schema.ts`) also rejects a boss whose aggro is shorter than the player's longest reach plus its body, or whose leash is not longer than its aggro. Before this fix, ranged or magic from about 6.9 tiles killed it with no risk.
- **From past the leash, damage never sticks.** A boss hit while the player is past the leash resets to full HP on its next step. With the shipped numbers, a player past the leash (11.5) cannot reach the boss at home anyway (reach 9.84).
- **A leash reset heals fully, on purpose.** Running past the leash mid-fight (into the entry hall) resets the boss to full HP, phase one, at home. That only ever favours the boss, so it cannot be used to whittle it down. It is the "you fled" rule. There is no partial regeneration.
- Known soft spot: the boss steers around pillars but can briefly catch on one while chasing. It still attacks a player in range, so this costs it a second or two, not the fight.

#### Fight length (re-measured for the M5 QA)

Measured in the sim with the shipped numbers. The boss is hit by non-stop basic attacks (god mode, no dodging, all free points in the style's stat), so real fights are longer:

| Level | Melee |  Magic | Ranged |
| ----: | ----: | -----: | -----: |
|     1 |  34 s | 49.6 s | 66.7 s |
|     3 |  16 s | 25.6 s | 28.9 s |
|     5 |  10 s | 16.9 s | 17.4 s |

QA measured 17–34 s at the level they tested, which agrees.

#### Dodge margin (proposed, tight)

| Key                                    | Value    | Note                                                                                                                                   |
| -------------------------------------- | -------- | -------------------------------------------------------------------------------------------------------------------------------------- |
| Shortest gap between two boss landings | 26 ticks | Phase two. The dodge cooldown is 24 ticks: a 2-tick margin.                                                                            |
| Dodge i-frames against a slam          | 10 ticks | A slam (r 2.4) is hard to walk out of. Dodging through it needs the dodge in the last 10 ticks of its windup (26, or 22 in phase two). |

Both are proposed. The margin is deliberately tight: a player can dodge every hit in phase two only by dodging on cue, and stepping out is the safer answer to cleave and spikes. If playtests find phase two unfair, lengthen `recoverTicks` before touching the dodge.

### Boss loot (`content/loot.json` → `bossLoot`)

| Key             | Value               | Why                                                                          |
| --------------- | ------------------- | ---------------------------------------------------------------------------- |
| Items per kill  | 2                   | Guaranteed, separate from the normal monster drop roll.                      |
| Rarity floor    | rare                | Rolled with the normal LUK-weighted table, then raised to rare if lower.     |
| Artifact chance | 25% each            | Same artifact catalog as M4.                                                 |
| Bases           | all seven           | Any gear slot.                                                               |
| Class Change    | never from monsters | M5: off. Since M6 the boss drops one (5%, Epic or above); monsters never do. |

The debug "Force rarity" setting overrides the floor, as for normal drops.

### Quests (`content/quests.json`)

| Quest                   | Objective               |  XP | Gold | Item           |
| ----------------------- | ----------------------- | --: | ---: | -------------- |
| Thin the Pack           | Slay 10 wolves          | 120 |   40 | Rare boots     |
| Moonleaf for the Healer | Gather 5 Moonleaf herbs | 100 |   30 | Rare accessory |
| The Warden Below        | Defeat the Cave Warden  | 300 |  150 | Epic weapon    |

| Key                | Value             | Why                                                                                                          |
| ------------------ | ----------------- | ------------------------------------------------------------------------------------------------------------ |
| Giver              | Elder Maren, town | Stands on the `quest-npc` marker.                                                                            |
| Talk radius        | 2.5 tiles         | The town respawn is inside it, so a new player sees the prompt.                                              |
| Herb gather radius | 0.6 tiles         | Walk onto the herb. The sprite is 48×48 with a pale glow (M5 QA), and pulses while the herb quest is active. |
| Herb regrow        | 600 ticks (30 s)  | Eight herbs on the map, so five are always within reach.                                                     |

Quests are one-time. Only accepted quests count kills or herbs, and abandoning one loses its progress. A quest whose objective is met (ready) cannot be abandoned; only the turn-in is left. A turn-in waits until the bag has a free slot: the giver's panel says the bag is full and Turn in stays disabled. Since M6 ground items are saved, but a quest reward is still held back until there is a bag slot rather than dropped on the ground. Herbs are quest progress, not bag items. Gold has no use yet beyond being saved. Since M6 both class quests, The Calling and The Unbinding Stone, are enabled.

## Save versions 5 and 6

Version 5 adds `gold`, `quests` (id, status, progress), and `world` (`bossDefeated`, `bossKills`). A version 4 save migrates with 0 gold, an empty quest log (every quest available), and the boss unbeaten. Gold, quest progress, and boss kills are clamped into range (`SAVE_LIMITS` in `src/core/save/character.ts`); duplicate quest ids or an unknown status reject the save as corrupt. A save that was migrated or clamped on load is written straight back to IndexedDB.

Version 6 (M5 QA fix) adds `world.bossRespawnTicks`: ticks left before a dead boss may return, 0 when it is alive. A version 5 save migrates with the boss alive. The value is clamped to 72,000 (an hour), and the sim also caps it at the boss's own 1200-tick timer. A dead boss stays dead across a reload for the rest of its timer, and it still only returns while the player is outside the dungeon.

Reload position: a save made inside the boss's leash (the Warden's Hall and the corridor) loads at the dungeon entrance spawn (10, 23.5), not beside the boss. A save anywhere else keeps its position.

A save that cannot be read (bad shape, failed migration, duplicate quest ids, and so on) shows "Your save could not be read, so a new character was started. A copy of the old save was kept." It is copied to `slot-1-corrupt` the moment it is detected, and `slot-1` is replaced with the fresh character straight away (M6 fix: before, the copy waited for the first autosave, so closing the tab first kept nothing).

## Milestone 6: classes (all proposed)

Everything below is `"status": "proposed"` in content and nothing is hard-coded: the class rules and skill numbers live in `content/classes.json` → `tuning`, the hotkeys in `content/controls.json` → `skillHotkeys`, the two class quests in `content/quests.json`, the Class Change item in `content/loot.json` → `classChange`, and the boss gap-closers in `content/boss.json`. Approved numbers (thresholds STR/AGI/INT 60 + VIT/DEX 40, rarity weights 5500/2800/1200/400/90/10, Class Change Epic+ at 5% from the boss and never from monsters, level cap 20, +2 stats and 5 points per level) are unchanged. Times are at 20 ticks per second.

### Classes

| Key                           | Value                                                                              | Why                                                                               |
| ----------------------------- | ---------------------------------------------------------------------------------- | --------------------------------------------------------------------------------- |
| Threshold stats               | base 10 + 2 per level + allocated points (gear and the class bonus do not count)   | A sword with +20 STR should not make you a Warrior; your own growth should.       |
| More than one class qualifies | the panel offers all of them and the player picks one                              | `multiThresholdChoice: "prompt"`, as signed off.                                  |
| Path A rarity                 | rolled from the normal rarity weights                                              | Same odds as loot.                                                                |
| Path B rarity                 | rolled among Legendary / Mythical / Unique, weights 400 / 90 / 10                  | The signed-off "Legendary or above" reward, keeping the normal relative odds.     |
| Class bonus stats             | Warrior STR +6 VIT +4, Archer AGI +6 DEX +4, Mage INT +6 DEX +4                    | Small next to level-20 stats (48 each); the class mostly changes what you can do. |
| Bonus multiplier by rarity    | Common ×1, Rare ×1.25, Epic ×1.5, Legendary ×2, Mythical ×2.5, Unique ×3 (rounded) | A Unique Warrior gets STR +18 VIT +12.                                            |
| Third skill                   | needs Legendary or above                                                           | Signed off; the debug panel can unlock it at any rarity.                          |
| Death                         | keeps the class                                                                    | Like level and gear.                                                              |
| Class Change                  | returns to classless; keeps level, stats, points, gear, and quests                 | Signed off. Using it reopens The Calling if it was done.                          |

### Skills (Q, F, R)

Damage is `base + stat × scale` and then goes through the normal defence, crit and damage rules. Each skill has its own cooldown and a mana cost (see Mana below). Q and F are the two base skills; R is the Legendary+ skill (R still respawns on the death screen).

| Skill       | Class / key | Damage                  |   Cooldown | Shape and other numbers                                                                                |
| ----------- | ----------- | ----------------------- | ---------: | ------------------------------------------------------------------------------------------------------ |
| Cleave      | Warrior Q   | 9 + STR × 0.9           |   60 (3 s) | Arc in front: centre 0.9 tiles ahead, radius 1.3, every monster inside.                                |
| Shield Bash | Warrior F   | 6 + STR × 0.5           |  120 (6 s) | Centre 0.7 ahead, radius 0.7; stuns 30 ticks (1.5 s), cancels a monster's windup.                      |
| Whirlwind   | Warrior R   | 8 + STR × 0.7 per pulse | 200 (10 s) | 3 pulses 8 ticks apart, radius 2.0 around the player, follows you.                                     |
| Multi-Shot  | Archer Q    | 4 + AGI × 0.5 per arrow | 50 (2.5 s) | 5 arrows over a 40° fan, 0.5 tiles/tick, range 9.                                                      |
| Roll Back   | Archer F    | 6 + AGI × 0.8           |  120 (6 s) | Rolls 2.2 tiles away from the aim (walls stop it) with 10 ticks of iframes, then one arrow at the aim. |
| Arrow Rain  | Archer R    | 5 + AGI × 0.5 per pulse | 240 (12 s) | At the aim (up to 8 tiles), radius 2.0, 4 pulses 8 ticks apart after a 10-tick delay.                  |
| Fireball    | Mage Q      | 12 + INT × 1.0          | 50 (2.5 s) | Bolt at 0.32 tiles/tick, range 9; bursts on the first hit for the same damage in a 1.5 radius.         |
| Frost Nova  | Mage F      | 5 + INT × 0.4           |  160 (8 s) | Radius 2.4 around the player; slows to half speed for 60 ticks (3 s).                                  |
| Meteor      | Mage R      | 30 + INT × 1.8          | 300 (15 s) | At the aim (up to 8 tiles), lands after 24 ticks (1.2 s) in a 2.2 radius.                              |

Stun and slow on the boss last half as long (`bossStatusMultiplier` 0.5) and a stun does not cancel a boss telegraph already on the floor. Skill markers are gold (Warrior), green (Archer), and blue/violet (Mage) so they never read as the red enemy telegraphs.

### Looks by class rarity

Class colours: Warrior `#e0533c`, Archer `#4fbf5a`, Mage `#4f86f0`. The player sprite is tinted toward the class colour; the rarity adds a glow and aura rings in the rarity colour.

| Rarity    | Tint | Glow | Aura rings |
| --------- | ---: | ---: | ---------: |
| Common    | 0.30 |    0 |          0 |
| Rare      | 0.40 | 0.35 |          0 |
| Epic      | 0.50 | 0.60 |          0 |
| Legendary | 0.55 | 0.70 |          1 |
| Mythical  | 0.60 | 0.85 |          2 |
| Unique    | 0.65 | 1.00 |          3 |

### Class quests

| Quest                                                  | Objective                   | Reward                                                     | Rules                                                                                                                                                                         |
| ------------------------------------------------------ | --------------------------- | ---------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| The Calling (`special-class-quest`)                    | defeat the Cave Warden once | XP 0, gold 0, choose Warrior / Archer / Mage at Legendary+ | Can be accepted any time; turn-in needs you classless. Reopened by a Class Change.                                                                                            |
| The Unbinding Stone (`class-change-town-quest`, US-14) | drive off 6 bandits         | 80 XP, 20 gold, one Epic Class Change                      | One time only, saved, never offered again; "Reset quests" in the debug panel does not reset it (only "Reset class quests" or a new character). Turn-in needs a free bag slot. |

### Boss gap-closers (M5 QA leftover a)

Phase one only attacked inside 2.2 tiles at half the player's speed, so circling at 4.5–6.5 tiles and dodging on cue killed it with no hits taken (Laila's p9b probe). It now has two ranged answers, both telegraphed like the rest:

| Attack         |                   Damage | Windup | Recover | Cooldown | Range       | Shape                                                                                                                           |
| -------------- | -----------------------: | -----: | ------: | -------: | ----------- | ------------------------------------------------------------------------------------------------------------------------------- |
| Charge         | 22, then an 18 shockwave |     16 |      12 |       90 | 3.5–9 tiles | Marks a 0.75-radius lane to 1 tile past where you will be (1 tile lead), rushes it, then a 2.2-radius shockwave 12 ticks later. |
| Boulder volley |                  16 each |     16 |      10 |      110 | 3–9 tiles   | Three 1.2-radius circles 10 ticks apart, each aimed 0.7 tiles ahead of you.                                                     |

p9b after the change (same probe, `/workspace/qa/m5-fix/probe/run.sh p9b`): 0 hitless kills in 48 runs over 6 seeds (2–7 hits taken each); re-run for the PR: 8 runs, 2–7 hits, 0 hitless, 0 deaths.

### Herbs (M5 QA leftover b)

The old herb-6 at (5.5, 32.5), behind a 1.43-tile gap, was removed and the herbs after it were renumbered, so the ids shifted: herb-6 is now the old herb-7 at game tile (17.5, 12.5), herb-7 is the old herb-8 at (26.5, 10.5), and a new herb-8 sits on open ground at (29.5, 13.5). (An earlier note gave "(39, 15)", which is the Tiled pixel position divided by 32, not a game coordinate.) All eight in game tiles: herb-1 (12.5, 12.5), herb-2 (17.5, 16.5), herb-3 (32.5, 14.5), herb-4 (30.5, 8.5), herb-5 (25.5, 14.5), herb-6 (17.5, 12.5), herb-7 (26.5, 10.5), herb-8 (29.5, 13.5). The map test now walks to every herb from every overworld spawn with a 0.95 clearance circle, which only fits where the way in is about two tiles wide.

## Save version 7

Version 7 adds `class` (`{ id, rarity }` or null), `classChoicePending` (a Calling reward not yet picked), and `ground`: up to 64 items on the floor with their zone, position, and ticks left, so boss drops survive a reload right after the kill. A version 6 save migrates classless with nothing on the ground. A consumable in the bag or on the ground must be a Class Change of Epic or above with no stat lines; duplicate ids or an id at or above the next serial reject the save. A timer of 1e308 or any value past 2^53 is clamped to its limit instead of rejecting the save (M5 QA leftover d). Ground timers: the schema accepts up to 72,000, but the game clamps each one to the drop lifetime, 2400 ticks (2 minutes), when it loads, so 2400 is the real cap.

## M6 QA fixes (all new numbers proposed)

### Mana (`content/combat.json` → `player.mana`, `content/classes.json` → each skill's `manaCost`)

The spec says only "INT: Magic damage and mana". Proposed:

| Key            | Value                         | At INT 10 (level 1) | At INT 28 (level 10) |
| -------------- | ----------------------------- | ------------------: | -------------------: |
| Max mana       | 20 + 2 × INT                  |                  40 |                   76 |
| Regen          | 1 + 0.04 × INT per second     |             1.4 / s |             2.12 / s |
| Basic attacks  | free (classless attacks too)  |                     |                      |
| Death, respawn | refills mana, keeps cooldowns |                     |                      |

INT counts base, level, allocated points, gear and the class bonus. Skill costs: Cleave 12, Shield Bash 15, Whirlwind 30, Multi-Shot 12, Roll Back 10, Arrow Rain 30, Fireball 14, Frost Nova 18, Meteor 40. A skill you cannot pay for is not cast: its button reads No mana and a notice says "Not enough mana: Fireball needs 14 (you have 9)" (at most once a second per skill). The debug panel has Refill mana.

### Boss balance (`content/boss.json`)

Laila's M6 probes (p22, p28) showed classes killing the Warden in 1.3–9 s, Common Warriors at levels 5–10 with no hits taken, and several stand-still kills with no hits. Two proposed changes:

| Key                           | Value                                                               | Why                                                                                                                                                                                                                                                                       |
| ----------------------------- | ------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `levelScaling.hpPerLevel`     | 0.25 (M7: 0.30, see below): max HP = 700 × (1 + 0.25 × (level − 1)) | Level 5: 1400, level 10: 2275, level 20: 4025. The fight's level is locked when the fight starts (the boss wakes or is provoked) for both HP and damage, so a level-up mid-fight changes neither. It is re-read between fights, once the boss is asleep again at full HP. |
| `levelScaling.damagePerLevel` | 0.08 (M7: 0.10, see below): every hit × (1 + 0.08 × (level − 1))    | Keeps its hits meaningful against level-10+ HP and defence.                                                                                                                                                                                                               |
| `attacks.slam.aftershock`     | 18 damage, 3.2-tile ring around the boss, 14 ticks after the slam   | One dodge (10 i-frame ticks, 24-tick cooldown) cannot cover both, so hugging the boss is no longer free.                                                                                                                                                                  |

Proposed fight times (kiting, the probe bots): classed 12–25 s, classless 25–60 s; standing still should lose or take many hits. Measured with the same probes after the change (6 seeds for p28):

| Probe | Case                                  | Before (1eecccb)    | After                 |
| ----- | ------------------------------------- | ------------------- | --------------------- |
| p28   | Warrior Common L5, kite               | 7.5–8.6 s, 0 hits   | 16.1–17.1 s, 2 hits   |
| p28   | Warrior Common L10, kite              | 4.5–5.5 s, 0 hits   | 13.8–15.1 s, 2 hits   |
| p28   | Archer Legendary L10, kite            | 2.6–3.9 s, 0–1 hits | 16.4–19.9 s, 2–4 hits |
| p28   | Mage Legendary L10, kite              | 3.5–5.0 s, 0–1 hits | 18.1–21.0 s, 2–4 hits |
| p28   | Classless L10, kite                   | 8.7–9.3 s, 1 hit    | 30.2–31.9 s, 3–4 hits |
| p22   | stand-still kills with 0 hits         | 7 of 21             | 0 of 21               |
| p22   | Common kite kills with 0 hits, L5–L10 | 2 of 6              | 0 of 6                |
| p9b   | classless L3/L5 kite bot, 8 runs      | 18–33 s, 2–7 hits   | 39–56 s, 6–10 hits    |

### Ground items

At most 64 drops lie on the ground at once. A new drop past that fades the oldest one that is not a Class Change, with a notice ("Too many drops on the ground: Lucky Charm faded"). A save with more than 64 is trimmed to the newest 64, not rejected, and a saved drop inside a wall or off the map is dropped.

### Smaller fixes

Cooldowns are saved (remaining ticks) and survive death. The Calling (US-15) does not count progress or complete while you have a class (or a class choice pending); it shows "Classless only". A stray `classChoicePending` in a save is cleared unless The Calling is done. A class pick and a Class Change save at once. "an Epic", not "a Epic". The Path B class choice shows no stat "Needs" lines. The talk prompt sits above the skill bar.

## Save version 8

Version 8 adds `mana` (clamped to 0–100,000, then to the real maximum when it loads) and `skillCooldowns` (skill id → ticks left, at most 16 entries of up to 6000 ticks; zero or negative entries are dropped). A version 7 save migrates with a full mana bar and no cooldowns. The ground list is trimmed to the newest 64.

## M7 close-out

### Boss balance pass (`content/boss.json`, proposed)

What was left from the M5/M6 QA notes: at level 10–20 a classed character could stand still in front of the Cave Warden and still win (15 of 36 classed stand-still runs at level 10, 26 of 36 at level 20). The original M5 QA concern (the "kite-plus-dodge" note) was that kiting plus dodging made the Warden a hitless fight: p9b on ff8853f went 8/8 with 0 hits. That was fixed in M6 (p9b 39–56 s, 6–10 hits, 0 hitless). Separately, the M7 probes showed that kiting without ever dodging still won most fights; that is an observation from these probes, not a QA finding. Two proposed values change. Nothing approved changed.

| Key                           | Old (M6, proposed) | New (M7, proposed) | Effect                                                                                           |
| ----------------------------- | ------------------ | ------------------ | ------------------------------------------------------------------------------------------------ |
| `levelScaling.hpPerLevel`     | 0.25               | 0.30               | Boss HP at level 5: 1400 → 1540, level 10: 2275 → 2590, level 20: 4025 → 4690.                   |
| `levelScaling.damagePerLevel` | 0.08               | 0.10               | Boss hit multiplier at level 5: ×1.32 → ×1.40, level 10: ×1.72 → ×1.90, level 20: ×2.52 → ×2.90. |

Level 1 is unchanged (both formulas start at level 1). Evidence: the M7 probe (`m7bal`, the p28 bot with kite, kite-without-dodge, and stand-still modes) for classless and Warrior/Archer/Mage at Common and Legendary, levels 5, 10 and 20, 6 seeds each (126 fights per mode), plus p9b/p9c.

| Measure (bot)                                     | Before (M6 values)      | After (M7 values)       |
| ------------------------------------------------- | ----------------------- | ----------------------- |
| Stand-still wins, classed, level 5                | 0 of 36                 | 0 of 36                 |
| Stand-still wins, classed, level 10               | 15 of 36                | 0 of 36                 |
| Stand-still wins, classed, level 20               | 26 of 36                | 6 of 36 (4–18% HP left) |
| Stand-still wins, classless, all levels           | 0 of 18                 | 0 of 18                 |
| Kite with dodges: wins                            | 126 of 126              | 126 of 126              |
| Kite with dodges: classed fight time              | 10.8–25.4 s             | 12.1–26.8 s             |
| Kite with dodges: classless fight time            | 25.9–38.6 s             | 30.8–41.8 s             |
| Kite without dodging: wins (observed)             | 125 of 126              | 121 of 126              |
| Classless L10 HP left, kite vs kite without dodge | 80–86% vs 56–63%        | 77–84% vs 21–53%        |
| p9b classless L3/L5, kite + dodge, 8 runs         | 8/8, 39–56 s, 6–10 hits | 8/8, 42–52 s, 6–9 hits  |
| p9c classless L3/L5, no dodge, 8 runs             | 2/8 kills, 6 deaths     | 1/8 kills, 8 deaths     |

The Legendary Warrior at level 20 can still win standing still (5 of 6), with 4–18% HP left. The slowest classed kite (Common Mage, level 5) is 25.2–26.8 s, just over the 25 s target.

### Save slots and save version 9

The spec (Saving, Q10) asks for three slots, a title screen with Continue and New Game (overwrite confirmation when the chosen slot is used), export and import of a save file, and the two limits stated in game. `content/save-policy.json` now says `"slots": 3` (proposed, as the whole file); the old `"furtherSlots": "later"` is gone.

- Slots are the IndexedDB keys `slot-1`, `slot-2` and `slot-3`. `slot-1` is the key every earlier version used, so an existing save shows up as slot 1. Each slot has its own `slot-N-corrupt` and `slot-N-newer` backup.
- Version 9 adds `savedAt` (wall-clock ms of the last write, or null) and `playTicks` (sim ticks played on this character). A version 8 save migrates with `savedAt: null` and `playTicks: 0`; it is written back at once with a fresh save time. Both are clamped, not rejected (`savedAt` 0 to 8.64e15, non-finite → null; `playTicks` 0 to 2,147,483,647). Every autosave or manual save stamps `savedAt`.
- Title screen: each slot shows level, class and rarity, zone, gold, time played, and when it was saved, or Empty, Unreadable save, or Saved by a newer version. Continue opens the most recently saved slot (a migrated save without a time counts as oldest). New Game asks for a slot; a used slot needs "Overwrite and start". Each slot can be played, exported, imported into (a used slot asks first), or deleted (asks first). The two limits from `save-policy.json` are listed under "About browser saves".
- In game, the Menu button (top right) has Save now, Export save file, Save and return to title, and the last save time, with the same two limits.
- Export file: JSON `{ "game": "journey-mmorpg-poc", "format": 1, "exportedAt": ISO time, "record": { "version", "data" } }`, named `journey-slot-N-YYYY-MM-DD-HH-MM-SS.json`, with the date and time in the player's local time (M7 QA fix; it was UTC before). Import refuses files over 2 MB, non-JSON, other games, another format, a newer save version, or a save that fails migration or checks, each with a reason. An older version is migrated on import.
- Debug and e2e: `?debug=1` still boots straight into slot 1 without the title. `&slot=2` picks another slot, `&title=1` shows the title screen.

### Test robustness notes (from the M6 stall QA)

- Short-lived effects in e2e: the Frost Nova slow check now holds the sim (`holdSim`) like the Shield Bash stun, and the boss telegraph check reads the attack from the same probe that saw it.
- Catch-up bursts: a frame hitch over 125 ms runs up to 8 ticks (0.4 s) at once (`MAX_CATCH_UP_STEPS` in `src/core/clock.ts`). Kept at 8 (decided after the M7 QA): a lower cap makes the game run slower than real time on slow machines, which is what the M6 stall fix removed.
- Debug-mode throughput: measured again on this box (headless Chrome, software rendering), `?debug=1` at 1440×900 ran 19.8–20.2 ticks/s with the panel shown or hidden, and 19.1–19.9 ticks/s with six CPU burners. The 5–14 ticks/s seen in the M6 stall QA did not reproduce.

### Definition of done, and where it is tested

| Done when the player can…          | Automated check                                                                                                   |
| ---------------------------------- | ----------------------------------------------------------------------------------------------------------------- |
| start classless                    | `m7-slots`: New Game in a chosen slot shows "Level 1 Classless"                                                   |
| level up                           | `progression`: levels up, allocates on the character sheet, and reloads the save                                  |
| unlock a class                     | `m6-classes`: Path A (stat threshold) and Path B (The Calling)                                                    |
| complete a quest                   | `quests`: accepts from Elder Maren, completes, turns in, gets paid                                                |
| clear the dungeon boss             | `boss`: enters the dungeon, telegraph, phase two, kill and loot; `m6-classes`: each class's skills hit the boss   |
| keep progress saved in the browser | `progression`, `save-versions`, `m6-mana`, `m7-slots`: reloads, migrations v4–v8 → v9, three slots, export/import |

A by-hand playthrough of the whole list on the live build is part of Laila's M7 re-QA.

### M7 QA fixes

- **The Menu pauses the game.** While the in-game Menu is open the 20 Hz sim does not tick, the same way the e2e `__journeyHoldSim` hook holds it, but in normal play too. Frames while the Menu is open never reach the clock, so no paused time is banked and no catch-up burst runs when it closes. Save now, the autosave interval, and the save on tab hide or close still write while paused, because they read the save directly. Closing the Menu (Back to game or Esc) resumes play where it stopped. Other panels (sheet, bag, quests) still leave the sim running, as before.
- **Import refuses a save this build cannot run.** After the usual parse and migration, an import is also checked against the content and the game's own restore: a placed character in an unknown zone, a ground item in an unknown zone, an item base that is not in the content, a quest id that is not in the content, an unknown class, or a cooldown for an unknown skill is refused as damaged, with a reason such as "The save in the file is damaged and cannot be used: it is in an unknown zone (moon)." Before, a zone like "moon" imported, and Play then replaced the slot with a fresh level 1 character.
- **Export file name in local time.** `journey-slot-N-<time>.json` now uses the player's local date and time instead of UTC.
- **Import size check before reading.** The chosen file's byte size is checked against the 2 MB limit before it is read; the check on the text now also counts bytes, not characters.
- Decisions kept after the M7 QA, all still proposed where they are values: boss `levelScaling` 0.30 HP / 0.10 damage per level, three save slots and the `journey-slot-N-<time>.json` name, and the 8-tick catch-up cap.

## Milestone 8: new region and overworld expansion (all new values proposed)

Shahiran chose "M8 adds a new region plus a modest expansion of the current overworld." Every M8 size and placement below is **proposed**.

### Map sizes

| Zone                     | Before | M8 (proposed)                                            |
| ------------------------ | ------ | -------------------------------------------------------- |
| Town                     | 26×22  | 26×22 (unchanged)                                        |
| Overworld                | 40×34  | 48×40 (8 columns added on the east, 6 rows on the south) |
| Dungeon                  | 20×28  | 20×28 (unchanged)                                        |
| The Wilds (new, `wilds`) | –      | 40×34                                                    |

The overworld grows only east and south, so no existing tile coordinate moves. The original 40×34 tiles are unchanged except 14 trees removed to widen two passages to two-tile clearance: the East Road passage (36–39, 14; 36–37, 15; 36, 16; 38, 17) and the South Meadow passage south of the wolf camp (4, 28–30; 5, 30; 7, 32–33). The eight Moonleaf herbs, the four original camps, the town and dungeon exits and every spawn stay where they were.

### Connections

- Town east edge, rows 4–6: a new gate to the Wilds (`to-wilds` → `wilds`/`from-town`). A road runs from the square east to it. The old east gate to the overworld (rows 14–16) is unchanged.
- Overworld east edge, rows 14–16: the East Road ends at a gate to the Wilds (`to-wilds` → `wilds`/`from-overworld`). Returning arrives at `from-wilds` (43.5, 15.5).
- The Wilds: west gate back to town (`to-town` → `town`/`from-wilds`, arrival 18.5, 5.5) and south gate back to the overworld (`to-overworld` → `overworld`/`from-wilds`).

### New content

- Overworld South Meadow (south strip, rows 34–37): a trail south from the wolf camp, a Meadow Slimes camp (camp id `z-meadow-slimes`, normal slimes, 4 as the slime `count`), a small pond, and a few rocks and bushes. The camp id sorts after `wolves`, so the seeded spawn positions of the existing camps do not change.
- Overworld East Road (east strip, rows 14–17): the road from the old east-edge gap to the Wilds gate.
- The Wilds: four camps reusing the existing monster types and stats unchanged (Wilds Wolves, Wilds Bandits, Wilds Boars, Wilds Slimes), a crossroads clearing where the roads meet, and a lake in the south-east. No new monster stats, loot or quests.

### Reserved for M10

The north-east hollow of the Wilds (tiles 32–37, 3–8) is kept clear, ringed with rocks, with a sealed stone at its back. A marker `hidden-dungeon-site` (`reserved-site`, status proposed) covers tiles 33–37, 4–8. It is not an exit and nothing is built there. M10 later built the hidden dungeon entrance here; see Milestone 10 below.

### Saves

No save version change; saves stay at version 9. A placed character or ground item in `wilds` is accepted because the zone list comes from `content/world.json`; unknown zones are still refused as damaged.

## Milestone 9: animal mounts and monster/boss rebalance (all new values proposed)

Shahiran approved starting M9 ("start M9", Dec 25). Every M9 number below is **proposed** and lives in `content/mounts.json`, `content/quests.json`, `content/monsters.json` and `content/boss.json`. Higher-grade mounts and the hidden dungeon are M10 and are not obtainable or built in M9.

### Mount grades

| Grade     | Riding speed | Stat bonus (always on once owned) | Cave Warden extra HP / damage |
| --------- | ------------ | --------------------------------- | ----------------------------- |
| Common    | +30%         | VIT +1                            | +5% / +3%                     |
| Rare      | +45%         | VIT +2, AGI +1                    | +10% / +5%                    |
| Epic      | +60%         | VIT +3, AGI +2, STR +1            | +15% / +8%                    |
| Legendary | +75%         | VIT +4, AGI +3, STR +2, LUK +1    | +20% / +10%                   |

Only the best owned grade counts; a higher grade replaces a lower one. The stat bonus applies whether riding or not, and riding adds only speed. In M9 only the Common mount can be obtained.

### Getting and using a mount

- New Elder Maren quest **A Steed for the Road** (`mount-common-quest`), offered from level 5 (proposed). Below level 5 it is listed with "Requires level 5" and Accept is disabled. Objective (proposed): drive off 5 boars. Reward (proposed): the Common mount, 100 XP, 40 gold. One-time: it stays done after debug "Reset quests".
- **M** summons or dismisses the mount (proposed). A **M Mount** button at the bottom right does the same for touch and click; it appears once a mount is owned.
- Speed: while riding, the gear multiplier (Wind Charm ×1.12) is multiplied by the mount's riding multiplier, then capped at ×2 total (`speedCapMultiplier`). With the shipped Wind Charm the cap is never reached (Legendary ×1.12 × 1.75 = ×1.96). Unmounted, the Wind Charm works as before.
- Dungeons (proposed, not yet decided by Shahiran): entering a dungeon while mounted dismounts the player (`dungeon.autoDismountOnEnter: true`), and a mount cannot be summoned inside a dungeon (`dungeon.allowSummonInside: false`). Both are switches in `content/mounts.json`. Leaving the dungeon does not re-summon the mount.
- Combat does not dismount: attacking, using a skill, or taking a hit keeps the player mounted (the early draft's dismount-on-combat was not in the approved plan).
- Death and respawn keep the riding state (respawn is in town).

### Monster rebalance

| Monster | HP before → after | Damage before → after |
| ------- | ----------------- | --------------------- |
| Wolf    | 36 → 39 (+8.3%)   | 9 → 9.7 (+7.8%)       |
| Boar    | 72 → 77 (+6.9%)   | 16 → 17.3 (+8.1%)     |
| Bandit  | 52 → 56 (+7.7%)   | 13 → 14 (+7.7%)       |
| Slime   | 22 → 24 (+9.1%)   | 6 → 6.5 (+8.3%)       |

The Wilds and dungeon camps reuse these types, so they change too. XP, defence and counts are unchanged.

### Cave Warden

The existing per-level scaling (0.30 HP / 0.10 damage per level) is unchanged. On top of it, HP and damage are multiplied by the best owned mount grade factor in the table above, locked when a fight starts like the level. A player with no mount sees no change.

### Saves

Save version 10 adds `mountGrade` (null or common/rare/epic/legendary) and `mounted` (riding state is saved, proposed choice). Version 9 saves migrate with no mount. An unknown grade, a missing field, or `mounted: true` with no mount is refused as damaged, on load and on import. A save that loads mounted inside a dungeon loads dismounted.

## Milestone 10: hidden dungeon (all new values proposed)

Shahiran approved starting M10 on Dec 30 at 13:41 MYT. Every new value is **proposed** in `content/hidden-dungeon.json` (`"status": "proposed"`), `content/world.json` and this section. Existing approved numbers are unchanged.

### Entrance

- In the Wilds' north-east hollow (tiles 32–37, 3–8), at the former reserved marker `hidden-dungeon-site`. The sealed stone stays at tile (34, 4).
- A non-blocking scratched cairn at tile (32, 9) shows its clue within 3 tiles: "Cold wind breathes through the planked stone to the north. Lay a hand on it."
- Within 3.2 tiles of the foot of the stone, E, a click or a tap opens it permanently. There is no level, quest or mount requirement. Opening while standing on the threshold requires stepping off and back on.
- Walking into the threshold (x 33.3–35.7, y 5–5.6) enters Whispering Hollow. The Wilds now exit to town, the overworld and the hidden dungeon.

### Whispering Hollow

- 18×22 tiles, two chambers joined by a passage. No boss.
- Four camps of 2 monsters each: slimes and wolves in the south chamber, bandits and boars in the north chamber (8 total).
- Enter at (9, 18.8). Walking south through the exit returns to the Wilds at (35, 7.3), south of the entrance.
- Dungeon role: entering auto-dismounts, and mounts cannot be summoned inside, as approved for M9.

### Monsters

Applied to the M9 values: ×1.8 HP, ×1.5 damage, +2 defence. XP, counts outside this zone, AI and respawn times are unchanged.

| Monster | M9 HP / damage / defence | Hidden dungeon HP / damage / defence |
| ------- | ------------------------ | ------------------------------------ |
| Slime   | 24 / 6.5 / 0             | 43.2 / 9.75 / 2                      |
| Wolf    | 39 / 9.7 / 0             | 70.2 / 14.55 / 2                     |
| Bandit  | 56 / 14 / 2              | 100.8 / 21 / 4                       |
| Boar    | 77 / 17.3 / 3            | 138.6 / 25.95 / 5                    |

Every hidden dungeon monster is stronger than the same type in the regular boss dungeon.

### Loot rarity

| Table                         | Common | Rare | Epic | Legendary | Mythical | Unique |
| ----------------------------- | ------ | ---- | ---- | --------- | -------- | ------ |
| Hidden dungeon (proposed)     | 30%    | 30%  | 25%  | 11%       | 3.5%     | 0.5%   |
| Other zones (approved global) | 55%    | 28%  | 12%  | 4%        | 0.9%     | 0.1%   |

Epic or better is 40% in the hidden dungeon. The existing LUK shift still applies on top of the selected table. The chance that a kill drops an item at all is unchanged.

### Mount drops

Each hidden dungeon monster kill has one independent, mutually exclusive mount roll. A drop is awarded immediately, with no inventory space needed.

| Grade     | Chance per kill | Gold if the grade is equal to or lower than the owned one |
| --------- | --------------- | --------------------------------------------------------- |
| Rare      | 4%              | 40                                                        |
| Epic      | 1.5%            | 80                                                        |
| Legendary | 0.5%            | 160                                                       |

- Total 6% per kill. LUK does not change these chances. The drop effect lasts 100 ticks (5 seconds).
- A higher grade replaces the owned one. An equal or lower grade leaves the mount unchanged and gives the gold above.
- Players with no mount can receive these drops (`requiresExistingMount: false`). Elder Maren still offers the Common mount through the same quest, and turning it in never downgrades a better mount.
- The M9 rules remain: always-on stats from the best grade only, riding adds only speed, total speed is capped at ×2, and the Cave Warden scales with the best grade.

### Save version 11

Adds `hiddenDungeonOpen` (boolean). Version 10 saves migrate with the entrance closed and keep their location and mount. Invalid values, and a save inside the hidden dungeon with the entrance closed, are refused on load and import. Debug-teleporting into the hidden dungeon also opens the entrance so the resulting save is valid. Opening the entrance and changing mount grade trigger an autosave.
