# Browser MMORPG POC

Milestone 3 of a single-player, desktop-browser MMORPG proof of concept. You can walk a starter town, an overworld, and a short dungeon stub, fight the monsters camped in the overworld, and level up. The view is a fixed-angle isometric camera that follows the character. Trees, houses, and walls sort in front of or behind the character as you pass them. Loot, quests, and classes are later milestones.

Requirements v0.2 are the source of the content. Where Muhammad approved different numbers for this milestone, the JSON uses those numbers.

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
scripts/generate-maps.mjs  Redraws the placeholder tiles and the three maps.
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

Also recorded, because v0.2 states them: what each stat governs, two skills per class plus one extra from Legendary up, gear slots, two artifact examples (`+20% crit chance`, and heal-on-kill with no amount), the example kill/collect/dungeon quests, the special class quest, controls, the three zones, and the proposed save policy (3 slots, autosave every 30 seconds).

Signed-off skill names live in `content/classes.json`. Classless: Basic melee attack, Basic ranged attack, Basic magic attack, and Dodge. Warrior: Cleave (AoE) and Shield Bash (stun), plus Whirlwind from Legendary up. Archer: Multi-Shot and Roll Back (dodge + shot), plus Arrow Rain from Legendary up. Mage: Fireball and Frost Nova (slow), plus Meteor from Legendary up. Damage and cooldowns are not on those objects. `skillNumbers` is `unagreed` until those numbers are signed off.

Proposed, and marked `"status": "proposed"` until they are signed off: basic-attack damage and cooldowns, dodge distance and i-frames, heal-on-kill, crits, and every monster's combat stats. They live in `content/combat.json` and `content/monsters.json`. The reasoning is in `docs/tuning.md`. Class skill numbers stay off `content/classes.json` (`skillNumbers` is still `unagreed`).

Proposed, and marked `"status": "proposed"` in `content/progression.json`: level 2 costs 100 XP, the level cap is 20, and a level-up refills HP. The reasoning and the XP table for levels 1–20 are in `docs/tuning.md`. `xpToNextLevel` rounds each 20% step to a whole number. Killing a monster adds its XP, and crossing the bar levels the character.

## Save

One IndexedDB slot, `slot-1`, in the database `mmorpg-poc`. `content/save-policy.json` records that single slot; more slots come later, with the title screen and export/import. The record is version 3: level, total XP, base stats, allocated points, unspent points, zone, position, attack style, current HP, and whether the character is alive. Version 0, the Milestone 0 placeholder, and a version 2 save with no HP migrate forward. A missing HP loads as a full bar. A dead character loads in town at full HP, the same as a respawn. A position inside a blocker or off the map loads on that zone's spawn. A corrupt record logs a warning and starts a fresh character. A save from a newer version is left untouched, a banner explains it, and autosave stays paused for that session. The game loads the slot on boot.

Autosave runs on level-up, on confirming an allocation, on a zone change, every 30 seconds, and on `beforeunload`, `pagehide`, or when the tab is hidden. Wipe save deletes the slot and resets the running character to level 1 in town.

## Maps

Three Tiled isometric maps, tile size 64×32:

| Zone      | File                         | What is there                                                                                                                                                         |
| --------- | ---------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Town      | `content/maps/town.tmj`      | Plaza, three houses, a quest NPC (the blue figure with a gold mark), trees you can walk behind, and an east gate.                                                     |
| Overworld | `content/maps/overworld.tmj` | Open ground, forest, rocks, a lake, a path from the town gate to a cave, and four camps: Wolves, Boars, Bandits, Slimes. Each camp spawns its monsters.               |
| Dungeon   | `content/maps/dungeon.tmj`   | A stub room: stone floor, walls, pillars, and a sealed north door. The door is the rest of the dungeon. The boss is Milestone 5. The map property `status` is `stub`. |

`content/world.json` records the same three zones and points at these files. It also holds `moveSpeedPerTick` (0.15), `playerRadius` (0.28), and `transitionLockTicks` (15).

A tile layer named `collision` (or any tile layer with `blocks` true) blocks one rectangle per occupied cell. The overworld lake is one polygon per water tile, so the whole tile is blocked, including the north edge a coarse circle used to leave open. `triggers` are zone exits (`targetZone`, `targetSpawn`). `spawns` are named points. `markers` label the quest NPC, the monster camps (with a `label` such as Wolves), the cave mouth, and the sealed door. Object positions are Tiled's isometric pixels; the core converts them to tile space.

Walking into a trigger moves you to that spawn. The lock (15 ticks) stops the arrival spawn from immediately firing a return trigger. Spawns themselves sit outside their own triggers.

`node scripts/generate-maps.mjs` redraws the tiles and the maps. The committed files are what the game loads.

## Camera and depth

The camera is fixed-angle. It does not rotate or tilt. It lerps after the character and its scroll is clamped to the map's rendered rectangle, with no extra padding. The clear color matches that zone's ground (cobble, grass, or stone), so a diamond corner reads as ground. A teleport or a zone change snaps the camera instead of sliding across the map.

Depth is the screen Y of a sprite's foot. Taller things (trees, houses, the character) use that foot, so walking north of a tree draws you behind the canopy and walking south draws you in front. Ground tiles stay at depth 0. The character's foot is their sim position. A prop's foot is the south corner of its tile, which is also where the image origin sits.

## Debug panel

The panel is not in the DOM during normal play. Press `` ` `` (backtick) to toggle it. `?debug=1` opens it on load. It shows FPS, the simulation tick, the configured tick rate, the current zone, and the character position. Teleport buttons go to town, the overworld, and the dungeon entrance (a spot in the overworld, in front of the cave). Coordinate teleport stays in the current zone. Show collision draws the blockers. Show hitboxes draws body, aggro, and attack radii. God mode ignores damage. Kill all defeats every living monster in the current zone. Spawn each places one of each monster beside the player. Set player HP writes the current health, and 0 kills. Grant XP adds that much experience. Set level jumps to a level and sets XP to the start of its bar. Force rarity and spawn item still only log. Save now, Load, and Wipe save use slot `slot-1`.

Checkboxes blur after a click. While a text field or the character sheet is focused, Phaser releases gameplay keys so they are not swallowed, including on the same turn as the click. F7, F8, and F9 work only while the debug panel is open. R on the death screen respawns even when the panel is closed.

## Playing

WASD moves. The mouse aims. Left click uses the current basic attack. 1 is melee, 2 is magic, 3 is ranged. Space dodges, with a short window where hits do not land. C opens the character sheet and Esc closes it. While the sheet is focused, WASD and attacks do not reach the simulation. Points you add there stay pending until Confirm, and Confirm is final. The overlay shows level, an XP bar, health, the current style, and the dodge cooldown. Each monster has its own health bar. A level-up flashes the character gold, floats the new level, and refills HP. At 0 HP a death screen appears. Respawn returns you to town at full health and keeps level, XP, stats, style, and god mode. Monsters idle, chase inside their aggro radius, attack in range, and walk home if they are pulled past the leash. A defeated monster comes back on its respawn timer. A kill heals the player by the proposed heal-on-kill amount and adds that monster's XP.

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

Unit tests cover the seeded RNG, the fixed-tick clock, command-driven simulation and interpolation, collision and sliding, the lake tile that used to be a gap, camp-mark color, Tiled map parsing, the shipped maps (including a scripted walk from town to the dungeon and back), the shipped content schema (including rejection of the old +10-all rule, the old class thresholds, and skill names that were not signed off), rarity tickets, damage, cooldowns, monster AI, death and respawn, heal-on-kill, the XP curve, level-up, point allocation, derived stats, save migration from the Milestone 0 stub, corrupt-save fallback, and an IndexedDB round-trip through `fake-indexeddb`. Projection math, camera bounds, depth order, text-entry focus, and the `?debug=1` rule are tested too. Playwright covers debug typing, including a field that is typed into on the same turn it is focused, and the character sheet.
