# Browser MMORPG POC

Milestone 9 (animal mounts) of a single-player, desktop-browser MMORPG proof of concept. You can walk a starter town, an overworld, and a dungeon, fight the monsters camped in the overworld, level up, pick up gear, take quests from Elder Maren, and fight the Cave Warden at the end of the dungeon. The view is a fixed-angle isometric camera that follows the character. Trees, houses, and walls sort in front of or behind the character as you pass them. Meet a class threshold and finish the class quest to become a Warrior, Archer, or Mage and use its Q/F/R skills. A title screen offers Continue and New Game over three save slots, with export and import of a save file.

## Milestones

- [x] M0: repo, tooling, deploy, debug shell
- [x] M1: isometric foundation (Tiled maps, movement, collision, depth sorting, follow camera)
- [x] M2: combat (three attack styles, four monsters with AI, death and respawn in town with no loss)
- [x] M3: progression and saving (stats, XP, levels, point allocation, character sheet, IndexedDB)
- [x] M4: loot (inventory, five gear slots and the artifact slot, rarity, passives)
- [x] M5: quests and dungeon (quest NPC, kill, collect, and dungeon quests, the dungeon and its boss). The one-time Class Change town quest (listed under US-14) moved to M6, with Class Change itself.
- [x] M6: classes (Warrior, Archer, Mage; thresholds and the special class quest; Q/F/R skills; rarity bonuses and looks; Class Change and its one-time town quest; boss gap-closers; save version 7), then the M6 QA fixes (mana from INT, boss level scaling, saved cooldowns, save version 8)
- [x] M7: close-out (boss balance pass, polish, three save slots with a title screen, export and import, save version 9; QA against the definition of done is Laila's re-QA)
- [ ] M8: new region, the Wilds (40×34), reached from a new town east gate and the overworld's East Road; modest overworld expansion to 48×40 (East Road and South Meadow); a spot reserved for the M10 hidden dungeon entrance. All M8 sizes and content are proposed.
- [ ] M9: animal mounts (Elder Maren quest from level 5 grants the Common mount; M or the Mount button summons and dismisses it; mount stat bonus always on; save version 10) and a monster and Cave Warden rebalance. All M9 numbers are proposed.
- [ ] M10: hidden dungeon, Whispering Hollow, behind a sealed stone in the north-east of the Wilds; stronger monsters, its own loot table, rare higher-grade mount drops; save version 11. All M10 numbers are proposed.

Requirements v0.3 are the source of the content (earlier notes in this file and in `docs/tuning.md` that cite v0.2 describe what each milestone shipped against). Where Muhammad approved different numbers for a milestone, the JSON uses those numbers. Numbers the spec does not give are marked `"status": "proposed"` in content and listed in `docs/tuning.md`.

Deviations from the spec, on purpose:

- Class thresholds count the character's own stats: base 10, plus +2 per level, plus the points you allocated. Gear and the class bonus do not count, so a sword cannot make you a Warrior.
- Mana ("INT: Magic damage and mana") has proposed numbers: 20 + 2 per INT, regenerating 1 + 0.04 per INT each second. Only class skills cost mana; the classless basic attacks stay free.
- The Cave Warden scales with your level when a fight starts (+25% HP and +8% damage per level above 1, proposed), so classes do not trivialise it.
- The Calling (US-15) is classless only: while you have a class its kill does not count and it cannot reach READY.

## Stack

- Phaser 3 renders. It does not own rules.
- TypeScript in `strict` mode. The compiler is 6.0 because `typescript-eslint` does not yet accept TypeScript 7.
- Vite bundles the client. `base` defaults to `./`. Set `BASE_PATH` when the site is served from a subpath (`BASE_PATH=/journey/` for GitHub Pages).
- Preact draws UI over the canvas.
- Zod validates content JSON at load.
- Vitest, ESLint, and Prettier.

Desktop Chrome, Firefox, and Edge are the target browsers.

## Layout

```
content/                 JSON the game loads. Numbers live here, not in code.
content/maps/            Tiled isometric maps (.tmj), the tileset (.tsj), and tiles.
src/core/                Pure simulation. No Phaser, Preact, or browser IO.
src/platform/save/       IndexedDB adapter for the core save interface.
src/game/                Phaser scene, isometric projection, and map rendering.
src/ui/                  Preact debug overlay and the small store it reads.
scripts/generate-maps.mjs  Redraws the placeholder tiles and the four maps.
```

`src/core` is checked twice. ESLint rejects Phaser, Preact, React, and browser globals. `tsconfig.core.json` typechecks that folder with the DOM library removed, so a stray `window` or `indexedDB` fails `npm run typecheck`. A unit test scans the same files.

## How the loop is split

Input becomes a command: `move`, `aim`, `attack`, `set-style`, `dodge`, `use-item`, `teleport`, `respawn`, or a debug command (`set-god-mode`, `kill-all`, `spawn-monster`, `set-hp`). Nothing else writes world state. A fixed clock (`content/progression.json` → `tickHz`, 20) steps the simulation. The scene interpolates sprites between the previous tick and the current one, and the camera follows the player with its own lerp. Item commands are still only recorded. Attacks, dodges, monster AI, and death resolve in the core.

WASD is eight-direction. The scene maps the keys into tile space (W is north, up the screen) and the simulation normalizes the vector, so a diagonal step is the same length as a cardinal one. Movement then slides a circle of radius `playerRadius` against the current zone's blockers and keeps it inside the map.

`SeededRng` is mulberry32. Same seed, same sequence, including after `getState()` / `fromState()`. Rarity rolls consume it. Movement does not.

## Content

Shipped JSON is validated by `src/core/content/schema.ts` on boot. A bad file stops the game and shows the error instead of a blank canvas.

| Rule              | Value                                                                    |
| ----------------- | ------------------------------------------------------------------------ |
| Starting stats    | STR AGI INT VIT DEX LUK, each 10                                         |
| Level-up          | +2 to every stat, plus 5 free points                                     |
| XP curve          | each level needs 20% more XP than the previous                           |
| Warrior           | STR 60 and VIT 40                                                        |
| Archer            | AGI 60 and DEX 40                                                        |
| Mage              | INT 60 and DEX 40                                                        |
| Rarity            | Common 55%, Rare 28%, Epic 12%, Legendary 4%, Mythical 0.9%, Unique 0.1% |
| Class Change item | Epic or higher, 5% boss drop, plus one from a one-time town quest        |
| Death             | respawn in town, no loss                                                 |
| Simulation        | 20 ticks per second                                                      |

Also recorded, because v0.2 states them: what each stat governs, two skills per class plus one extra from Legendary up, gear slots, the example kill/collect/dungeon quests, the special class quest, controls, the three zones, and the proposed save policy (3 slots, autosave every 30 seconds). The two spec artifact examples are still in `content/artifacts.json`. The playable catalog is five artifacts, marked proposed, and the heal-on-kill example now has a proposed amount.

Signed-off skill names live in `content/classes.json`. Classless: Basic melee attack, Basic ranged attack, Basic magic attack, and Dodge. Warrior: Cleave (AoE) and Shield Bash (stun), plus Whirlwind from Legendary up. Archer: Multi-Shot and Roll Back (dodge + shot), plus Arrow Rain from Legendary up. Mage: Fireball and Frost Nova (slow), plus Meteor from Legendary up. Damage and cooldowns are not on those objects. `skillNumbers` is `unagreed` until those numbers are signed off.

Proposed, and marked `"status": "proposed"` until they are signed off: basic-attack damage and cooldowns, dodge distance and i-frames, heal-on-kill, crits, and every monster's combat stats. They live in `content/combat.json` and `content/monsters.json`. The reasoning is in `docs/tuning.md`. Class skill numbers stay off `content/classes.json` (`skillNumbers` is still `unagreed`).

Proposed, and marked `"status": "proposed"` in `content/progression.json`: level 2 costs 100 XP, the level cap is 20, and a level-up refills HP. The reasoning and the XP table for levels 1–20 are in `docs/tuning.md`. `xpToNextLevel` rounds each 20% step to a whole number. Killing a monster adds its XP, and crossing the bar levels the character.

Proposed, and marked `"status": "proposed"` in `content/loot.json`: bag size 20, rarity stat multipliers, affix lines, item base stats, per-monster drop chances, and the LUK bonuses on drop chance and rarity. The reasoning is in `docs/tuning.md`. The approved rarity weights are unchanged. Class Change was a content hook with drops disabled in M5; since M6 the boss can drop one (5%, Epic or above).

## Save

Three IndexedDB slots, `slot-1`, `slot-2` and `slot-3`, in the database `mmorpg-poc` (`content/save-policy.json`: 3 slots, proposed). `slot-1` is the key earlier versions used, so an existing save appears as slot 1. The title screen lists the slots (level, class, zone, gold, time played, save time), opens the most recently saved one with Continue, starts New Game in a chosen slot (a used slot asks before it is overwritten), and exports, imports (a used slot asks first), or deletes a slot. It states that saves can be edited by a determined user and are lost if site or browser data is cleared. In game, Menu (top right) pauses the game and saves, exports, or saves and returns to the title. Export writes a JSON file (`journey-slot-N-<time>.json`); import checks its size before reading it, migrates an older version, and refuses anything else with a reason, including a save that names a zone, item, quest, or class this build does not have. The record is version 9: level, total XP, base stats, allocated points, unspent points, zone, position, attack style, current HP, whether the character is alive, the inventory, the equipped items, gold, the quest log, boss progress (defeated, kill count, and the ticks left on a dead boss's respawn timer), the class and its rarity, a pending class choice, the items on the ground (up to 64, with their time left), the current mana, each skill's remaining cooldown, when it was saved, and the time played. A version 4 save migrates with 0 gold, every quest available, and the boss unbeaten; a version 5 save migrates with the boss alive; a version 6 save migrates classless with nothing on the ground; a version 7 save migrates with a full mana bar and no cooldowns; a version 8 save migrates with no save time and no time played. A ground list longer than 64 is trimmed to the newest 64, and a drop inside a wall or off the map is dropped, instead of rejecting the save. A class pick (Path A or B) and a Class Change are saved at once. Timers past 2^53 (such as 1e308) are clamped, not rejected. A dead boss stays dead across a reload for the rest of its timer. A save made inside the boss's leash (the Warden's Hall and its corridor) loads at the dungeon entrance instead of beside the boss. Out-of-range gold, quest progress, or boss kills are clamped, and a save that was migrated or clamped on load is written straight back. Version 0, the Milestone 0 placeholder, a version 2 save with no HP, and a version 3 save migrate forward. A version 3 save becomes an empty inventory. A missing HP loads as a full bar. A dead character loads in town at full HP, the same as a respawn. A position inside a blocker or off the map loads on that zone's spawn. A corrupt record (including a quest log with duplicate ids) logs a warning, is copied to that slot's `-corrupt` backup (`slot-1-corrupt` for slot 1) at once, starts a fresh character (written to the slot straight away), and shows a banner saying so. A save from a newer version is left untouched, copied once to that slot's `-newer` backup, a banner explains it, and autosave stays paused for that session. Save now then says it was not saved. The game loads the chosen slot when you leave the title screen. Ground drops are saved, so boss loot survives a reload.

Autosave runs on level-up, on confirming an allocation, on a zone change, on a quest status change or boss kill, every 30 seconds, and on `beforeunload`, `pagehide`, or when the tab is hidden. Wipe save deletes the slot and resets the running character to level 1 in town.

## Maps

Four Tiled isometric maps, tile size 64×32:

| Zone      | File                         | What is there                                                                                                                                                                                                                             |
| --------- | ---------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Town      | `content/maps/town.tmj`      | Plaza, three houses, Elder Maren the quest giver (the blue figure; ! means a quest is offered, ? that one is ready to turn in), trees you can walk behind, and the east gate to the overworld, plus (M8) a second east gate to the Wilds. |
| Overworld | `content/maps/overworld.tmj` | Open ground, forest, rocks, a lake, a path from the town gate to a cave, four camps (Wolves, Boars, Bandits, Slimes) that spawn their monsters, and eight Moonleaf herbs.                                                                 |
| Dungeon   | `content/maps/dungeon.tmj`   | An entry hall with a Cave Slimes camp, a corridor two tiles wide, and the Warden's Hall to the north, where the Cave Warden (the boss) waits.                                                                                             |

`content/world.json` records the same zones (four since M8) and points at these files. It also holds `moveSpeedPerTick` (0.15), `playerRadius` (0.28), and `transitionLockTicks` (15).

A tile layer named `collision` (or any tile layer with `blocks` true) blocks one rectangle per occupied cell. The overworld lake is one polygon per water tile, so the whole tile is blocked, including the north edge a coarse circle used to leave open. `triggers` are zone exits (`targetZone`, `targetSpawn`). `spawns` are named points. `markers` label the quest NPC, the monster camps (with a `label` such as Wolves), the cave mouth, the herbs (`herb`), the boss room (`boss-room`), and the boss's spawn (`boss-spawn`). Object positions are Tiled's isometric pixels; the core converts them to tile space.

Walking into a trigger moves you to that spawn. The lock (15 ticks) stops the arrival spawn from immediately firing a return trigger. Spawns themselves sit outside their own triggers.

`node scripts/generate-maps.mjs` redraws the tiles and the maps. The committed files are what the game loads.

## Camera and depth

The camera is fixed-angle. It does not rotate or tilt. It lerps after the character and its scroll is clamped to the map's rendered rectangle, with no extra padding. The clear color matches that zone's ground (cobble, grass, or stone), so a diamond corner reads as ground. A teleport or a zone change snaps the camera instead of sliding across the map.

Depth is the screen Y of a sprite's foot. Taller things (trees, houses, the character) use that foot, so walking north of a tree draws you behind the canopy and walking south draws you in front. Ground tiles stay at depth 0. The character's foot is their sim position. A prop's foot is the south corner of its tile, which is also where the image origin sits.

## Debug panel

The panel is not in the DOM during normal play. Press `` ` `` (backtick) to toggle it. `?debug=1` opens it on load and publishes `window.__journey` for tests. Without that query the probe stays unpublished, unless a test sets `window.__journeyProbe` before the page loads. It shows FPS, the simulation tick, the configured tick rate, the current zone, and the character position. Teleport buttons go to town, the overworld, the dungeon entrance (a spot in the overworld, in front of the cave), the dungeon hall, and the boss room. Coordinate teleport stays in the current zone. Show collision draws the blockers. Show hitboxes draws body, aggro, and attack radii. God mode ignores damage. Kill all defeats every living monster in the current zone. Spawn each places one of each monster beside the player. Set player HP writes the current health, and 0 kills. Grant XP adds that much experience. Set level jumps to a level and sets XP to the start of its bar. Force drops makes the next loot rolls use the selected rarity. Roll rarity clears that. Spawn at player places an item of the selected rarity and slot at your feet, and walking onto it picks it up. Random loot roll grants one drop straight into the bag, or onto the ground if the bag is full. Clear inventory empties the bag and the equipped slots. Drop rate multiplier scales kill drops (0 to 1000). Under Quests and boss: Complete marks a quest's objective met (accepting it first if needed), Reset quests makes every standard quest available again (not the class quests), Boss phase 1 restores the boss to full HP in phase one, Boss phase 2 drops it to the threshold and enrages it, Set boss HP writes its health (at least 1), and Kill boss defeats it from anywhere, with its loot. Under Class: Set class sets the chosen class and rarity, Make classless removes it, Reset class quests makes The Calling and the one-time Unbinding Stone available again, Spawn Class Change drops one at your feet (Epic, or the chosen rarity if it is Legendary or above), Refill mana fills the mana bar, and the checkbox unlocks the Legendary+ third skill at any rarity. Save now, Load, and Wipe save use the running slot. `?debug=1` skips the title and opens slot 1; add `&slot=2` or `&slot=3` for another slot, or `&title=1` to show the title screen.

Checkboxes blur after a click. While a text field or the character sheet is focused, Phaser releases gameplay keys so they are not swallowed, including on the same turn as the click. F7, F8, and F9 work only while the debug panel is open. R on the death screen respawns even when the panel is closed. With the panel open, R also respawns while alive, but only while classless: with a class, R is the third skill.

## Playing

WASD moves. The mouse aims. Left click uses the current basic attack. 1 is melee, 2 is magic, 3 is ranged. Space dodges, with a short window where hits do not land. C opens the character sheet and Esc closes it. I opens the inventory and Esc closes that first. While the sheet or the inventory is focused, WASD and attacks do not reach the simulation. Points you add on the sheet stay pending until Confirm, and Confirm is final. The sheet also lists the six equipment slots, including the artifact slot, and the derived stats include worn gear. The overlay shows level, an XP bar, health, the current style, and the dodge cooldown. Each monster has its own health bar. A level-up flashes the character gold, floats the new level, and refills HP. At 0 HP a death screen appears. Respawn returns you to town at full health and keeps level, XP, stats, style, gear, and god mode. Monsters idle, chase inside their aggro radius, attack in range, and walk home if they are pulled past the leash. A defeated monster comes back on its respawn timer. A kill heals the player by the proposed heal-on-kill amount, adds that monster's XP, and may leave a coloured drop. Walk over a drop to pick it up. Legendary and above show a beam and a name. A toast names the drop. In the inventory, hover a cell for the tooltip, including a comparison with the equipped piece. Equip, unequip, or drop. Epic and above ask before a drop.

Quests: stand near Elder Maren in town (the town respawn is in range) and press E to talk. Accept a quest, and the tracker in the bottom right shows its progress. L opens the quest log, where a quest can also be abandoned. Kills and herbs only count for accepted quests; walk onto a Moonleaf herb (the glowing white flower) to gather it. When a quest says done, return to Elder Maren and Turn in for XP, gold, and an item. The reward needs a free bag slot: with a full bag, the panel says so and Turn in waits. A quest that is ready to turn in can no longer be abandoned. Esc or E closes the conversation; Esc or L closes the log.

Classes: every character starts classless with the basic melee, ranged, and magic attacks and dodge. Path A: spend points until your own stats reach a class threshold (Warrior STR 60 + VIT 40, Archer AGI 60 + DEX 40, Mage INT 60 + DEX 40); a panel offers the class (or each class you qualify for) and you pick one, with a rarity rolled from the normal loot odds. Path B: Elder Maren's The Calling asks you to defeat the Cave Warden; turn it in while classless and choose any class at Legendary or above. Q and F are your class's two skills, and R is the third, which needs a Legendary or higher class (R still respawns on the death screen). The bar at the bottom shows each skill, its cooldown, and its mana cost; the skills aim at the mouse. The blue Mana bar under HP drains as you cast and refills over time; a skill you cannot afford reads No mana, and pressing it shows "Not enough mana: … needs N (you have M)". Cooldowns keep running through death and a reload. A class adds bonus stats that grow with its rarity, tints the character, and higher rarities add a glow and aura. The Unbinding Stone, a one-time town quest, pays a Class Change item: use it from the bag (I, select it, Use, confirm) to go back to classless, keeping your level, stats, gear, and quests. A Class Change can also drop from the boss (5%, Epic or above), never from monsters.

The dungeon: the cave in the overworld leads to an entry hall, then north to the Warden's Hall. The Cave Warden wakes when you come within 10 tiles or hit it from anywhere, and it follows you up to its leash (the end of the corridor). Every attack marks a red circle on the floor that fills as it charges; step out or dodge before it fills. At half health it roars and enters phase two: faster, with spikes aimed at you. It drops two items of rare or better. If you die you respawn in town with nothing lost and the boss resets to full health; it also resets if you leave. A defeated boss returns after a minute, once you are out of the dungeon.

## Scripts

Requires Node.js 22 or newer.

```bash
npm install
npm run dev        # http://127.0.0.1:47321
npm run build      # writes dist/
npm run preview    # serves dist/ on the same port
npm test
npm run lint       # ESLint and Prettier
npm run typecheck
npm run check      # lint, typecheck, test, and build
```

`.npmrc` sets `legacy-peer-deps=true`. npm 10's installer crashes while walking Vitest's optional peer dependencies (`Cannot read properties of null (reading 'edgesOut')`). The flag is the workaround so `npm ci` works.

## Checks

`npm run check` is the gate: lint, both TypeScript projects (app and DOM-free core) plus the Vite config, unit tests, and the production build.

`.github/workflows/ci.yml` is the only GitHub Actions workflow, so the gate is not run twice. Pull requests and pushes run `npm ci` and `npm run check`. The Pages configure, upload, and deploy steps run only when the repository variable `PAGES_ENABLED` is `true`. The deploy step also has `continue-on-error`, so a Pages 404 cannot turn the run red. The check job decides whether the run is green.

## GitHub Pages

Pages is off until someone turns it on. While it is off, the workflow skips the Pages jobs. The production site for this project is the Vercel deploy.

To publish GitHub Pages as well:

1. Open **Settings → Secrets and variables → Actions → Variables**.
2. Add a repository variable named `PAGES_ENABLED` with the value `true`.
3. Open **Settings → Pages → Build and deployment** and set **Source** to **GitHub Actions**.
4. Re-run the workflow on `main` (or push a commit). The Pages jobs configure the site, upload `dist/`, and deploy it.

`configure-pages` is called with `enablement: true`. Turning Pages on needs repository administration, which the workflow token may not have, so step 3 is still required if the configure step cannot enable the site itself.

When `PAGES_ENABLED` is `true`, a push to `main` builds with `BASE_PATH=/journey/` so asset URLs match a project site such as `https://<user>.github.io/journey/`. Otherwise the check build leaves `BASE_PATH` unset and keeps `base` at `./`, which is what Vercel and a local build use. For any other subpath, build with `BASE_PATH=/that/subpath/ npm run build`.

`vercel.json` is still there for an optional Vercel deploy: Vite framework, `npm run build`, output `dist/`, and a rewrite to `index.html`.

## Tests

Unit tests cover the seeded RNG, the fixed-tick clock, command-driven simulation and interpolation, collision and sliding, the lake tile that used to be a gap, camp-mark color, Tiled map parsing, the shipped maps (including a scripted walk from town to the dungeon and back), the shipped content schema (including rejection of the old +10-all rule, the old class thresholds, and skill names that were not signed off), rarity tickets and a long seeded distribution check, drop tables, equip and unequip, artifact passives, inventory capacity, damage, cooldowns, monster AI, death and respawn, heal-on-kill, the XP curve, level-up, point allocation, derived stats, save migration from the Milestone 0 stub through version 9, save slots, Continue and New Game slot choice, export and import checks, mana and saved cooldowns, the 64-item ground cap, quests, the boss (waking on damage, the leash, phases, telegraphs, seeded determinism, respawn and its saved timer), boss loot, corrupt-save fallback, the newer-save backup, and an IndexedDB round-trip through `fake-indexeddb`. Projection math, camera bounds, depth order, text-entry focus, and the `?debug=1` rule are tested too. Playwright covers debug typing, including a field that is typed into on the same turn it is focused, the character sheet, and picking up and equipping an item.
