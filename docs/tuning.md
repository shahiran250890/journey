# Proposed combat numbers

These values are not signed off. They live in `content/combat.json` and `content/monsters.json` with `"status": "proposed"`. Zod checks the shape. Change the JSON to tune them; the simulation does not hard-code the amounts, cooldowns, or monster stats.

The player starts at 10 in every stat. Damage before defence is `base + stat × scale`. A critical hit (roll under `LUK × critChancePerLuk`) multiplies that total by `critMultiplier`. Final damage is `max(minDamage, round(scaled − defence))`. Max HP is `round(maxHpBase + VIT × maxHpPerVit)`. Defence is `VIT × defencePerVit`. At the starting stats that is **120 HP**, **4 defence**, and a **4%** crit chance.

DEX is not applied yet. Accuracy is geometric (the swing or bolt has to touch the body). Cast speed is not applied. Both stay available for a later pass. XP from a kill is stored on the player and is not spent; leveling is Milestone 3. Class skill damage stays off `content/classes.json` (`skillNumbers` is still `unagreed`).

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

Wolves are the pack. One is a short fight; three will kill a player who stands still. Boars are slow and thick. Bandits are the dangerous camp: two of them outpace heal-on-kill. Slimes are the introduction, and killing one heals more than it dealt. Respawn times are short so a cleared camp fills back in while you walk to the next one. XP is recorded only; it does not level the character yet.

Body radii are 0.26 (wolf), 0.32 (boar), 0.28 (bandit), and 0.30 (slime). Attack range is center to center, a little past the two bodies touching. Camps place `count` monsters on open cells with `spawnGridStep` 0.5 and a separate RNG stream (`spawnSalt` 17) so crit rolls do not depend on how the camp was filled.

Monster attacks wind up for `attackWindupTicks` (6 ticks, 0.3 seconds at 20 Hz) before the hit is checked. The monster flashes and a ring marks the ground during that windup. Dodging, or leaving attack range, during the windup avoids the hit. Walking back on the leash refills the monster to full HP. Damage, cooldowns, and the other numbers in the tables above are unchanged.
