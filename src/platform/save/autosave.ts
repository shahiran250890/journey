import { STAT_IDS } from '../../core/progression.ts';
import type { CharacterSave } from '../../core/save/character.ts';
import type { SaveStore } from '../../core/save/types.ts';

export interface SaveFingerprint {
  level: number;
  zoneId: string;
  unspent: number;
  allocated: string;
}

export function fingerprint(save: CharacterSave): SaveFingerprint {
  return {
    level: save.level,
    zoneId: save.zoneId,
    unspent: save.unspent,
    allocated: STAT_IDS.map((id) => save.allocated[id]).join(','),
  };
}

/** Level-up wins over the unspent change it also causes. The first snapshot is not a save. */
export function autosaveTrigger(
  previous: SaveFingerprint | null,
  next: SaveFingerprint,
): 'level-up' | 'zone' | 'allocate' | null {
  if (previous === null) return null;
  if (next.level !== previous.level) return 'level-up';
  if (next.zoneId !== previous.zoneId) return 'zone';
  if (next.unspent !== previous.unspent || next.allocated !== previous.allocated) return 'allocate';
  return null;
}

export function createAutosave(options: {
  read: () => CharacterSave;
  store: SaveStore<CharacterSave>;
  slotId: string;
  intervalMs: number;
}): {
  baseline: () => void;
  afterTick: () => void;
  saveNow: () => Promise<void>;
  start: () => void;
} {
  let previous: SaveFingerprint | null = null;
  const write = (save: CharacterSave) => options.store.save(options.slotId, save);
  return {
    baseline() {
      previous = fingerprint(options.read());
    },
    afterTick() {
      const save = options.read();
      const next = fingerprint(save);
      const reason = autosaveTrigger(previous, next);
      previous = next;
      if (reason) void write(save);
    },
    saveNow() {
      const save = options.read();
      previous = fingerprint(save);
      return write(save);
    },
    start() {
      const flush = () => {
        void write(options.read());
      };
      window.setInterval(flush, options.intervalMs);
      window.addEventListener('beforeunload', flush);
      document.addEventListener('visibilitychange', () => {
        if (document.visibilityState === 'hidden') flush();
      });
    },
  };
}
