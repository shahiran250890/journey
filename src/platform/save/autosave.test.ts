import { describe, expect, it } from 'vitest';
import { freshCharacterSave } from '../../core/save/character.ts';
import { createMemoryKeyValueStore } from '../../core/save/memory.ts';
import {
  AUTOSAVE_FLUSH_EVENTS,
  autosaveTrigger,
  bindAutosaveFlush,
  createAutosave,
  fingerprint,
} from './autosave.ts';

describe('autosave triggers', () => {
  it('saves on level-up, zone change, and allocation, and ignores the first snapshot', () => {
    const base = fingerprint(freshCharacterSave());
    expect(autosaveTrigger(null, base)).toBeNull();
    expect(autosaveTrigger(base, base)).toBeNull();
    expect(autosaveTrigger(base, { ...base, level: 2 })).toBe('level-up');
    expect(autosaveTrigger(base, { ...base, zoneId: 'overworld' })).toBe('zone');
    expect(autosaveTrigger(base, { ...base, unspent: 5 })).toBe('allocate');
    expect(autosaveTrigger(base, { ...base, allocated: '1,0,0,0,0,0' })).toBe('allocate');
    expect(autosaveTrigger(base, { ...base, level: 2, unspent: 5 })).toBe('level-up');
    expect(autosaveTrigger(base, { ...base, quests: 'wolves:active|0' })).toBe('quest');
  });

  it('saves at once on a class pick (either path) and on a Class Change', () => {
    const classless = fingerprint(freshCharacterSave());
    const pending = fingerprint({ ...freshCharacterSave(), classChoicePending: true });
    const mage = fingerprint({
      ...freshCharacterSave(),
      class: { id: 'mage', rarity: 'legendary' },
    });
    // Path A: classless → a class.
    expect(autosaveTrigger(classless, mage)).toBe('class');
    // Path B: The Calling turned in (pending), then the pick.
    expect(autosaveTrigger(classless, pending)).toBe('class');
    expect(autosaveTrigger(pending, mage)).toBe('class');
    // Class Change: back to classless.
    expect(autosaveTrigger(mage, classless)).toBe('class');
  });

  it('flushes on pagehide as well as beforeunload and a hidden tab', () => {
    const events: string[] = [];
    let interval = 0;
    const target = {
      addEventListener: (type: string) => events.push(type),
      setInterval: () => {
        interval += 1;
        return 1;
      },
      document: {
        addEventListener: (type: string) => events.push(type),
        visibilityState: 'visible',
      },
    };
    let flushes = 0;
    bindAutosaveFlush(
      target,
      () => {
        flushes += 1;
      },
      30_000,
    );
    expect(events).toEqual(['beforeunload', 'pagehide', 'visibilitychange']);
    expect(AUTOSAVE_FLUSH_EVENTS).toContain('pagehide');
    expect(interval).toBe(1);
    expect(flushes).toBe(0);
  });

  it('does not write while autosave is paused', async () => {
    const backend = createMemoryKeyValueStore();
    let writes = 0;
    let level = 1;
    const autosave = createAutosave({
      read: () => ({ ...freshCharacterSave(), level }),
      store: {
        async load() {
          return null;
        },
        async save(slotId, data) {
          writes += 1;
          await backend.set(slotId, data);
        },
        async clear() {
          return undefined;
        },
      },
      slotId: 'slot-1',
      intervalMs: 30_000,
    });
    autosave.baseline();
    autosave.pause();
    level = 2;
    autosave.afterTick();
    await expect(autosave.saveNow()).rejects.toThrow('Not saved: a newer save is present');
    expect(writes).toBe(0);
    expect(await backend.get('slot-1')).toBeNull();
  });

  it('stamps each write with the save time into the chosen slot and reports it', async () => {
    const backend = createMemoryKeyValueStore();
    const saved: number[] = [];
    const autosave = createAutosave({
      read: () => freshCharacterSave(),
      store: {
        async load() {
          return null;
        },
        async save(slotId, data) {
          await backend.set(slotId, data);
        },
        async clear() {
          return undefined;
        },
      },
      slotId: 'slot-3',
      intervalMs: 30_000,
      now: () => 1_765_780_000_000,
      onSaved: (savedAt) => saved.push(savedAt),
    });
    await autosave.saveNow();
    expect(await backend.get('slot-3')).toMatchObject({ savedAt: 1_765_780_000_000 });
    expect(await backend.get('slot-1')).toBeNull();
    expect(saved).toEqual([1_765_780_000_000]);
  });
});
