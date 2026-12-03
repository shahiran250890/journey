import { loadShippedContent } from './core/content/shipped.ts';
import { progressionRulesFromContent, type CombatStatRules } from './core/progression.ts';
import { CHARACTER_SLOT, loadCharacterOrFresh } from './core/save/character.ts';
import { createGame } from './game/createGame.ts';
import { createJourneySimulation } from './game/world.ts';
import { createAutosave } from './platform/save/autosave.ts';
import { createBrowserSaveStore } from './platform/save/browserSave.ts';
import './style.css';
import { patchDebug } from './ui/debugStore.ts';
import { mountUi } from './ui/mountUi.tsx';

const WORLD_SEED = 1;

async function main(): Promise<void> {
  const ui = document.querySelector('#ui');
  const gameRoot = document.querySelector('#game');
  if (!(ui instanceof HTMLElement) || !(gameRoot instanceof HTMLElement)) {
    throw new Error('The page is missing the game mount points.');
  }
  try {
    const content = loadShippedContent();
    const progression = progressionRulesFromContent(
      content.progression,
      content.combat.feedbackTicks,
    );
    const save = await createBrowserSaveStore(progression);
    const simulation = createJourneySimulation(content, WORLD_SEED);
    const loaded = await loadCharacterOrFresh(save, CHARACTER_SLOT);
    if (loaded) {
      try {
        simulation.restore(loaded);
      } catch (error) {
        console.warn('Save is corrupt. Starting a fresh character.', error);
      }
    }
    const autosave = createAutosave({
      read: () => simulation.toSave(),
      store: save,
      slotId: CHARACTER_SLOT,
      intervalMs: content.savePolicy.autosaveIntervalSeconds * 1000,
    });
    autosave.baseline();
    autosave.start();
    const combatRules: CombatStatRules = {
      maxHpBase: content.combat.player.maxHpBase,
      maxHpPerVit: content.combat.player.maxHpPerVit,
      defencePerVit: content.combat.player.defencePerVit,
      critChancePerLuk: content.combat.critChancePerLuk,
      meleeBase: content.combat.attacks.melee.baseDamage,
      meleeScale: content.combat.attacks.melee.statScale,
      rangedBase: content.combat.attacks.ranged.baseDamage,
      rangedScale: content.combat.attacks.ranged.statScale,
      magicBase: content.combat.attacks.magic.baseDamage,
      magicScale: content.combat.attacks.magic.statScale,
    };
    mountUi(ui, {
      tickHz: content.progression.tickHz,
      xpGrant: content.progression.xpForLevelTwo,
      rules: combatRules,
      rarities: content.rarity.tiers.map((tier) => tier.id),
      onGrantXp: (amount) => {
        try {
          simulation.enqueue({ type: 'grant-xp', amount });
        } catch (error) {
          console.error('[debug] grant xp failed', error);
        }
      },
      onSetLevel: (level) => {
        try {
          simulation.enqueue({ type: 'set-level', level });
        } catch (error) {
          console.error('[debug] set level failed', error);
        }
      },
      onAllocate: (points) => {
        try {
          simulation.enqueue({ type: 'allocate', points });
        } catch (error) {
          console.error('[debug] allocate failed', error);
        }
      },
      onSaveNow: () => autosave.saveNow(),
      onLoad: async () => {
        const data = await loadCharacterOrFresh(save, CHARACTER_SLOT);
        if (!data) {
          console.warn('No save to load.');
          throw new Error('No save to load.');
        }
        simulation.restore(data);
        autosave.baseline();
      },
      onWipeSave: () => save.clear(CHARACTER_SLOT),
      onForceRarity: (rarity) => console.log('[debug] force rarity', rarity),
      onSpawnItem: (itemId) => console.log('[debug] spawn item', itemId),
      onTeleport: (target) => {
        try {
          if (target.kind === 'coordinates') {
            simulation.enqueue({
              type: 'teleport',
              zoneId: simulation.getState().zoneId,
              x: target.x,
              y: target.y,
            });
            return;
          }
          simulation.enqueue({
            type: 'teleport',
            zoneId: target.zoneId,
            spawnId: target.spawnId,
          });
        } catch (error) {
          console.error('[debug] teleport failed', error);
        }
      },
      onToggleCollision: (show) => patchDebug({ showCollision: show }),
      onToggleHitboxes: (show) => patchDebug({ showHitboxes: show }),
      onGodMode: (enabled) => {
        patchDebug({ godMode: enabled });
        simulation.enqueue({ type: 'set-god-mode', enabled });
      },
      onKillAll: () => simulation.enqueue({ type: 'kill-all' }),
      onSpawnEach: () => {
        for (const monster of content.monsters.types) {
          simulation.enqueue({ type: 'spawn-monster', monsterId: monster.id });
        }
      },
      onSetHp: (hp) => {
        try {
          simulation.enqueue({ type: 'set-hp', hp });
        } catch (error) {
          console.error('[debug] set hp failed', error);
        }
      },
      onRespawn: () => simulation.enqueue({ type: 'respawn' }),
      onSetStyle: (style) => simulation.enqueue({ type: 'set-style', style }),
    });
    createGame({
      parent: gameRoot,
      simulation,
      tickHz: content.progression.tickHz,
      monsterIds: content.monsters.types.map((monster) => monster.id),
      playerRadius: content.world.playerRadius,
      afterTick: () => autosave.afterTick(),
    });
  } catch (error) {
    console.error(error);
    const panel = document.createElement('div');
    panel.className = 'boot-error';
    const title = document.createElement('h1');
    title.textContent = 'The game failed to start';
    const detail = document.createElement('p');
    detail.textContent = error instanceof Error ? error.message : 'Unknown error.';
    panel.append(title, detail);
    ui.replaceChildren(panel);
  }
}

void main();
