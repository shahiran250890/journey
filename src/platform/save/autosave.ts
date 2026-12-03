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
  const write = (save: CharacterSave) => {
    if (paused) return Promise.resolve();
    return options.store.save(options.slotId, save);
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
      if (reason) void write(save);
    },
    saveNow() {
      const save = options.read();
      previous = fingerprint(save);
      return write(save);
    },
    pause() {
      paused = true;
    },
    resume() {
      paused = false;
    },
    start() {
      const flush = () => {
        void write(options.read());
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
