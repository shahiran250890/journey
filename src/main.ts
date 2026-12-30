import { loadShippedContent } from './core/content/shipped.ts';
import { progressionRulesFromContent, type CombatStatRules } from './core/progression.ts';
import {
  CHARACTER_SAVE_VERSION,
  CHARACTER_SLOT,
  SAVE_SLOT_IDS,
  readCharacterSlot,
  type CharacterSave,
  type SaveSlotId,
} from './core/save/character.ts';
import { importRefsFromContent, unusableSaveReason } from './core/save/importRefs.ts';
import {
  exportFileName,
  exportSaveFile,
  readSaveFile,
  readSlotSummaries,
} from './core/save/slots.ts';
import { canonicalJson } from './core/save/store.ts';
import type { Command as SimulationCommand } from './core/simulation.ts';
import { createGame } from './game/createGame.ts';
import { createJourneySimulation } from './game/world.ts';
import { createAutosave } from './platform/save/autosave.ts';
import { createBrowserSaveStore } from './platform/save/browserSave.ts';
import type { SaveStore } from './core/save/types.ts';
import type { ContentBundle } from './core/content/load.ts';
import type { ProgressionRules } from './core/progression.ts';
import './style.css';
import { patchDebug } from './ui/debugStore.ts';
import { debugEnabledFromSearch } from './ui/debugQuery.ts';
import { mountTitle, mountUi, unmountUi } from './ui/mountUi.tsx';
import { setLastSaved } from './ui/saveStatus.ts';
import { slotName } from './ui/slotText.ts';
import { CORRUPT_SAVE_MESSAGE, NEWER_SAVE_MESSAGE, setSaveNotice } from './ui/saveNotice.ts';

const WORLD_SEED = 1;

function enqueueSafely(
  simulation: { enqueue: (command: SimulationCommand) => void },
  command: SimulationCommand,
): void {
  try {
    simulation.enqueue(command);
  } catch (error) {
    console.error(`[journey] ${command.type} failed`, error);
  }
}

/** Starts a file download of text in the browser. */
function download(fileName: string, text: string): void {
  const url = URL.createObjectURL(new Blob([text], { type: 'application/json' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = fileName;
  document.body.append(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function isRecord(value: unknown): value is { version: number; data: unknown } {
  return (
    typeof value === 'object' &&
    value !== null &&
    typeof (value as { version?: unknown }).version === 'number'
  );
}

/**
 * The page URL that opens the title screen. Debug and e2e loads (?debug=1)
 * skip the title unless they ask for it with title=1.
 */
function titleUrl(): string {
  const url = new URL(window.location.href);
  url.searchParams.delete('slot');
  if (debugEnabledFromSearch(url.search)) url.searchParams.set('title', '1');
  return url.toString();
}

/** ?slot=2 picks the slot a debug load opens; anything else means slot 1. */
function slotFromSearch(search: string): SaveSlotId {
  const value = `slot-${new URLSearchParams(search).get('slot') ?? '1'}`;
  return (SAVE_SLOT_IDS as readonly string[]).includes(value)
    ? (value as SaveSlotId)
    : CHARACTER_SLOT;
}

interface Boot {
  ui: HTMLElement;
  gameRoot: HTMLElement;
  content: ContentBundle;
  progression: ProgressionRules;
  save: SaveStore<CharacterSave>;
}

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
    const boot: Boot = { ui, gameRoot, content, progression, save };
    const search = window.location.search;
    const params = new URLSearchParams(search);
    if (debugEnabledFromSearch(search) && params.get('title') !== '1') {
      await startGame(boot, slotFromSearch(search), 'load');
      return;
    }
    showTitle(boot);
  } catch (error) {
    showBootError(ui, error);
  }
}

function showBootError(ui: HTMLElement, error: unknown): void {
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

function showTitle(boot: Boot): void {
  const { ui, content, progression, save } = boot;
  const importRefs = importRefsFromContent(content);
  document.body.classList.add('on-title');
  let leaving = false;
  const leave = (slotId: SaveSlotId, mode: 'load' | 'new') => {
    if (leaving) return;
    leaving = true;
    unmountUi(ui);
    document.body.classList.remove('on-title');
    startGame(boot, slotId, mode).catch((error: unknown) => showBootError(ui, error));
  };
  mountTitle(ui, {
    tickHz: content.progression.tickHz,
    disclosures: content.savePolicy.disclosures,
    readSlots: () => readSlotSummaries(save),
    onPlay: (slotId) => leave(slotId, 'load'),
    onNewGame: (slotId) => leave(slotId, 'new'),
    onExport: async (slotId) => {
      const raw = await save.readRaw?.(slotId);
      if (!isRecord(raw)) throw new Error('Nothing to export.');
      const now = new Date();
      download(exportFileName(slotId, now), exportSaveFile(raw, now));
    },
    onReadImport: (text) =>
      readSaveFile(text, progression, (save) => unusableSaveReason(save, importRefs)),
    onImport: (slotId, imported) => save.save(slotId, { ...imported, savedAt: Date.now() }),
    onDelete: (slotId) => save.clear(slotId),
  });
}

async function startGame(boot: Boot, slotId: SaveSlotId, mode: 'load' | 'new'): Promise<void> {
  const { ui, gameRoot, content, save } = boot;
  const simulation = createJourneySimulation(content, WORLD_SEED);
  const autosave = createAutosave({
    read: () => simulation.toSave(),
    store: save,
    slotId,
    intervalMs: content.savePolicy.autosaveIntervalSeconds * 1000,
    onSaved: (savedAt) => {
      simulation.markSaved(savedAt);
      setLastSaved(savedAt);
    },
  });
  // New Game: the player already confirmed the overwrite on the title screen.
  if (mode === 'new') await save.clear(slotId);
  const loaded = await readCharacterSlot(save, slotId);
  // A new game is written at once, so its slot shows as used straight away.
  let rewriteSave = mode === 'new';
  if (loaded.kind === 'ready') {
    try {
      simulation.restore(loaded.save);
      // A migrated or clamped save is written back at once, so IndexedDB
      // holds what the game is actually running.
      rewriteSave =
        loaded.repaired || canonicalJson(loaded.save) !== canonicalJson(simulation.toSave());
    } catch (error) {
      // It parsed but could not be used: copy it aside now, then start fresh.
      console.warn('Save is corrupt. Starting a fresh character.', error);
      await save.quarantine?.(slotId);
      simulation.resetToNewCharacter();
      setSaveNotice(CORRUPT_SAVE_MESSAGE);
      rewriteSave = true;
    }
  } else if (loaded.kind === 'corrupt') {
    // The store already copied the record to the corrupt slot during the
    // load. Replace the unreadable slot with the new character straight away.
    setSaveNotice(CORRUPT_SAVE_MESSAGE);
    rewriteSave = true;
  } else if (loaded.kind === 'newer') {
    setSaveNotice(NEWER_SAVE_MESSAGE);
    autosave.pause();
  }
  autosave.baseline();
  autosave.start();
  if (rewriteSave) {
    autosave.saveNow().catch((error: unknown) => {
      console.warn('Could not rewrite the repaired save.', error);
    });
  }
  const combatRules: CombatStatRules = {
    maxHpBase: content.combat.player.maxHpBase,
    maxHpPerVit: content.combat.player.maxHpPerVit,
    defencePerVit: content.combat.player.defencePerVit,
    critChancePerLuk: content.combat.critChancePerLuk,
    critMultiplier: content.combat.critMultiplier,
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
    onEquip: (instanceId) => {
      try {
        simulation.enqueue({ type: 'equip', instanceId });
      } catch (error) {
        console.error('[debug] equip failed', error);
      }
    },
    onUnequip: (slot) => {
      try {
        simulation.enqueue({ type: 'unequip', slot });
      } catch (error) {
        console.error('[debug] unequip failed', error);
      }
    },
    onDrop: (instanceId) => {
      try {
        simulation.enqueue({ type: 'drop-item', instanceId });
      } catch (error) {
        console.error('[debug] drop failed', error);
      }
    },
    onSaveNow: () => autosave.saveNow(),
    onLoad: async () => {
      const data = await readCharacterSlot(save, slotId);
      if (data.kind === 'newer') {
        setSaveNotice(NEWER_SAVE_MESSAGE);
        autosave.pause();
        throw new Error(NEWER_SAVE_MESSAGE);
      }
      if (data.kind !== 'ready') {
        console.warn('No save to load.');
        throw new Error('No save to load.');
      }
      setSaveNotice(null);
      try {
        simulation.restore(data.save);
      } catch (error) {
        await save.quarantine?.(slotId);
        throw error;
      }
      autosave.baseline();
      if (data.repaired) await autosave.saveNow();
    },
    onWipeSave: async () => {
      await save.clear(slotId);
      simulation.resetToNewCharacter();
      setSaveNotice(null);
      autosave.resume();
      autosave.baseline();
    },
    onForceRarity: (rarity) => {
      try {
        simulation.enqueue({ type: 'set-forced-rarity', rarity });
      } catch (error) {
        console.error('[debug] force rarity failed', error);
      }
    },
    onSpawnGear: (rarity, slot) => {
      try {
        simulation.enqueue({ type: 'spawn-item', rarity, slot });
      } catch (error) {
        console.error('[debug] spawn item failed', error);
      }
    },
    onGrantLoot: () => {
      try {
        simulation.enqueue({ type: 'grant-loot' });
      } catch (error) {
        console.error('[debug] loot roll failed', error);
      }
    },
    onClearInventory: () => {
      try {
        simulation.enqueue({ type: 'clear-inventory' });
      } catch (error) {
        console.error('[debug] clear inventory failed', error);
      }
    },
    onSetDropRate: (multiplier) => {
      try {
        simulation.enqueue({ type: 'set-drop-rate', multiplier });
      } catch (error) {
        console.error('[debug] drop rate failed', error);
      }
    },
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
    onHiddenMountDrop: (grade) => simulation.enqueue({ type: 'debug-hidden-mount', grade }),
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
    onAcceptQuest: (questId) => enqueueSafely(simulation, { type: 'accept-quest', questId }),
    onTurnInQuest: (questId) => enqueueSafely(simulation, { type: 'turn-in-quest', questId }),
    onAbandonQuest: (questId) => enqueueSafely(simulation, { type: 'abandon-quest', questId }),
    onCompleteQuest: (questId) => enqueueSafely(simulation, { type: 'complete-quest', questId }),
    onResetQuests: () => enqueueSafely(simulation, { type: 'reset-quests' }),
    onSetBossPhase: (phase) => enqueueSafely(simulation, { type: 'set-boss-phase', phase }),
    onSetBossHp: (hp) => enqueueSafely(simulation, { type: 'set-boss-hp', hp }),
    onKillBoss: () => enqueueSafely(simulation, { type: 'kill-boss' }),
    onUseItem: (itemId) => enqueueSafely(simulation, { type: 'use-item', itemId }),
    onUseSkill: (slot) => enqueueSafely(simulation, { type: 'use-skill', slot }),
    onToggleMount: () => enqueueSafely(simulation, { type: 'toggle-mount' }),
    onOpenHiddenDungeon: () => enqueueSafely(simulation, { type: 'open-hidden-dungeon' }),
    onUnlockClass: (classId) => enqueueSafely(simulation, { type: 'unlock-class', classId }),
    onChooseClass: (classId) => enqueueSafely(simulation, { type: 'choose-class', classId }),
    onSetClass: (classId, rarity) =>
      enqueueSafely(simulation, { type: 'set-class', classId, rarity }),
    onResetClassQuests: () => enqueueSafely(simulation, { type: 'reset-class-quests' }),
    onRefillMana: () => enqueueSafely(simulation, { type: 'refill-mana' }),
    onSetExtraSkills: (enabled) =>
      enqueueSafely(simulation, { type: 'set-extra-skill-unlock', enabled }),
    onSpawnClassChange: (rarity) =>
      enqueueSafely(simulation, { type: 'spawn-class-change', rarity }),
    menu: {
      slotLabel: slotName(slotId),
      autosaveSeconds: content.savePolicy.autosaveIntervalSeconds,
      disclosures: content.savePolicy.disclosures,
      onSaveNow: () => autosave.saveNow(),
      onExport: async () => {
        const now = new Date();
        const record = {
          version: CHARACTER_SAVE_VERSION,
          data: { ...simulation.toSave(), savedAt: now.getTime() },
        };
        download(exportFileName(slotId, now), exportSaveFile(record, now));
      },
      onQuitToTitle: async () => {
        try {
          await autosave.saveNow();
        } catch (error) {
          // A newer save in this slot blocks writes on purpose; leave anyway.
          console.warn('Not saved before returning to the title.', error);
        }
        window.location.assign(titleUrl());
      },
    },
  });
  createGame({
    parent: gameRoot,
    simulation,
    tickHz: content.progression.tickHz,
    monsterIds: content.monsters.types.map((monster) => monster.id),
    playerRadius: content.world.playerRadius,
    afterTick: () => autosave.afterTick(),
  });
}

void main();
