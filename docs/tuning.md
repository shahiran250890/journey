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
