import { EQUIP_SLOTS } from '../../core/loot/types.ts';
import { STAT_IDS } from '../../core/progression.ts';
import type { CharacterSave } from '../../core/save/character.ts';
import type { SaveStore } from '../../core/save/types.ts';

export const NEWER_SAVE_BLOCKED = 'Not saved: a newer save is present';

export interface SaveFingerprint {
  level: number;
  zoneId: string;
  unspent: number;
  allocated: string;
  items: string;
  equipment: string;
  /** Quest statuses and boss kills: accepting, turning in, or the boss falling saves. */
  quests: string;
  /** Class, rarity, and a pending choice: a class pick or a Class Change saves at once. */
  characterClass: string;
  hiddenDungeonOpen: boolean;
  mountGrade: string | null;
}

export function fingerprint(save: CharacterSave): SaveFingerprint {
  return {
    level: save.level,
    zoneId: save.zoneId,
    unspent: save.unspent,
    allocated: STAT_IDS.map((id) => save.allocated[id]).join(','),
    items: save.items.map((item) => item.instanceId).join(','),
    equipment: EQUIP_SLOTS.map((slot) => save.equipment[slot] ?? '').join(','),
    quests: `${save.quests.map((quest) => `${quest.id}:${quest.status}`).join(',')}|${save.world.bossKills}`,
    hiddenDungeonOpen: save.hiddenDungeonOpen,
    mountGrade: save.mountGrade,
    characterClass: `${save.class ? `${save.class.id}:${save.class.rarity}` : 'none'}|${String(save.classChoicePending)}`,
  };
}

/** Level-up wins over the unspent change it also causes. The first snapshot is not a save. */
export function autosaveTrigger(
  previous: SaveFingerprint | null,
  next: SaveFingerprint,
): 'level-up' | 'class' | 'zone' | 'allocate' | 'loot' | 'quest' | null {
  if (previous === null) return null;
  if (next.level !== previous.level) return 'level-up';
  if (next.characterClass !== previous.characterClass) return 'class';
  if (next.zoneId !== previous.zoneId) return 'zone';
  if (next.unspent !== previous.unspent || next.allocated !== previous.allocated) return 'allocate';
  if (next.items !== previous.items || next.equipment !== previous.equipment) return 'loot';
  if (next.quests !== previous.quests) return 'quest';
  if (next.hiddenDungeonOpen !== previous.hiddenDungeonOpen) return 'quest';
  if (next.mountGrade !== previous.mountGrade) return 'loot';
  return null;
}

export interface AutosaveFlushTarget {
  addEventListener: (type: string, listener: () => void) => void;
  setInterval: (handler: () => void, ms: number) => unknown;
  document: {
    addEventListener: (type: string, listener: () => void) => void;
    visibilityState: string;
  };
}

/** Page lifecycle events that flush a save. `pagehide` covers mobile and bfcache closes. */
export const AUTOSAVE_FLUSH_EVENTS = ['beforeunload', 'pagehide'] as const;

export function bindAutosaveFlush(
  target: AutosaveFlushTarget,
  flush: () => void,
  intervalMs: number,
): void {
  target.setInterval(flush, intervalMs);
  for (const event of AUTOSAVE_FLUSH_EVENTS) target.addEventListener(event, flush);
  target.document.addEventListener('visibilitychange', () => {
    if (target.document.visibilityState === 'hidden') flush();
  });
}

export function createAutosave(options: {
  read: () => CharacterSave;
  store: SaveStore<CharacterSave>;
  slotId: string;
  intervalMs: number;
  /** Wall-clock time for the save's `savedAt` (the title screen shows it). */
  now?: () => number;
  /** Called after a write lands, with the time it was stamped. */
  onSaved?: (savedAt: number) => void;
}): {
  baseline: () => void;
  afterTick: () => void;
  saveNow: () => Promise<void>;
  pause: () => void;
  resume: () => void;
  start: () => void;
} {
  let previous: SaveFingerprint | null = null;
  let paused = false;
  const write = (save: CharacterSave, manual: boolean) => {
    if (paused) {
      if (manual) return Promise.reject(new Error(NEWER_SAVE_BLOCKED));
      return Promise.resolve();
    }
    const savedAt = (options.now ?? Date.now)();
    return options.store
      .save(options.slotId, { ...save, savedAt })
      .then(() => options.onSaved?.(savedAt));
  };
  return {
    baseline() {
      previous = fingerprint(options.read());
    },
    afterTick() {
      const save = options.read();
      const next = fingerprint(save);
      const reason = autosaveTrigger(previous, next);
      previous = next;
      if (reason) void write(save, false);
    },
    saveNow() {
      const save = options.read();
      previous = fingerprint(save);
      return write(save, true);
    },
    pause() {
      paused = true;
    },
    resume() {
      paused = false;
    },
    start() {
      const flush = () => {
        void write(options.read(), false);
      };
      bindAutosaveFlush(
        {
          addEventListener: (type, listener) => window.addEventListener(type, listener),
          setInterval: (handler, ms) => window.setInterval(handler, ms),
          document: {
            addEventListener: (type, listener) => document.addEventListener(type, listener),
            get visibilityState() {
              return document.visibilityState;
            },
          },
        },
        flush,
        options.intervalMs,
      );
    },
  };
}
