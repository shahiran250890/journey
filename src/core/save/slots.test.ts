import { describe, expect, it } from 'vitest';
import { run, shippedClassWorld } from '../classes/world.fixture.ts';
import { loadShippedContent } from '../content/shipped.ts';
import { progressionRulesFromContent } from '../progression.ts';
import {
  CHARACTER_SAVE_VERSION,
  SAVE_LIMITS,
  SAVE_SLOT_IDS,
  characterMigrations,
  corruptBackupKey,
  freshCharacterSave,
  newerBackupKey,
  parseCharacterSave,
  readCharacterSlot,
} from './character.ts';
import { createMemoryKeyValueStore } from './memory.ts';
import {
  SAVE_FILE_MAX_BYTES,
  continueSlot,
  exportFileName,
  importFileTooLarge,
  exportSaveFile,
  firstFreeSlot,
  readSaveFile,
  readSlotSummaries,
  type SlotSummary,
} from './slots.ts';
import { createSaveStore } from './store.ts';

const content = loadShippedContent();
const rules = progressionRulesFromContent(content.progression, content.combat.feedbackTicks);

function slotStore(backend = createMemoryKeyValueStore()) {
  return createSaveStore({
    backend,
    version: CHARACTER_SAVE_VERSION,
    migrations: characterMigrations,
    parse: (data) => parseCharacterSave(data, rules),
    backupNewerKey: newerBackupKey,
    backupCorruptKey: corruptBackupKey,
  });
}

/** A version 8 record: the current save without the version 9 fields. */
function version8Data(): Record<string, unknown> {
  const save: Record<string, unknown> = { ...freshCharacterSave(), revision: 8, gold: 12 };
  delete save.savedAt;
  delete save.playTicks;
  delete save.mountGrade;
  delete save.mounted;
  delete save.hiddenDungeonOpen;
  return save;
}

describe('save version 9 (M7 save slots)', () => {
  it('is version 9 with three slots, slot 1 keeping the old key', () => {
    expect(CHARACTER_SAVE_VERSION).toBe(11);
    expect(SAVE_SLOT_IDS).toEqual(['slot-1', 'slot-2', 'slot-3']);
    expect(content.savePolicy.slots).toBe(SAVE_SLOT_IDS.length);
  });

  it('migrates a version 8 save with no save time and no time played, keeping everything else', async () => {
    const backend = createMemoryKeyValueStore();
    await backend.set('slot-1', { version: 8, data: version8Data() });
    const loaded = await readCharacterSlot(slotStore(backend), 'slot-1');
    if (loaded.kind !== 'ready') throw new Error(`expected ready, got ${loaded.kind}`);
    expect(loaded.repaired).toBe(true);
    expect(loaded.save.revision).toBe(11);
    expect(loaded.save.savedAt).toBeNull();
    expect(loaded.save.playTicks).toBe(0);
    expect(loaded.save.gold).toBe(12);
  });

  it('clamps a tampered save time and time played instead of rejecting the save', () => {
    const save = parseCharacterSave(
      { ...freshCharacterSave(), savedAt: 1e308, playTicks: -5 },
      rules,
    );
    expect(save.savedAt).toBe(SAVE_LIMITS.savedAt);
    expect(save.playTicks).toBe(0);
    expect(
      parseCharacterSave({ ...freshCharacterSave(), savedAt: Number.NaN }, rules).savedAt,
    ).toBeNull();
    expect(() =>
      parseCharacterSave({ ...freshCharacterSave(), savedAt: 'today' }, rules),
    ).toThrow();
  });

  it('keeps each slot separate, with its own corrupt and newer backups', async () => {
    const backend = createMemoryKeyValueStore();
    const store = slotStore(backend);
    await store.save('slot-1', { ...freshCharacterSave(), gold: 1 });
    await backend.set('slot-2', { version: 99, data: {} });
    await backend.set('slot-3', { version: CHARACTER_SAVE_VERSION, data: { level: 'x' } });
    const summaries = await readSlotSummaries(store);
    expect(summaries.map((summary) => summary.kind)).toEqual(['ready', 'newer', 'corrupt']);
    expect(await backend.get('slot-2-newer')).toEqual({ version: 99, data: {} });
    expect(await backend.get('slot-3-corrupt')).toEqual({
      version: CHARACTER_SAVE_VERSION,
      data: { level: 'x' },
    });
    // Neither slot was rewritten, and slot 1 has no backups.
    expect(await backend.get('slot-2')).toEqual({ version: 99, data: {} });
    expect(await backend.get('slot-1-corrupt')).toBeNull();
    expect(await backend.get('slot-1-newer')).toBeNull();
  });

  it('counts time played across a reload and resets it for a new character', () => {
    const { sim } = shippedClassWorld();
    run(sim, 40);
    const first = sim.toSave();
    expect(first.playTicks).toBe(40);
    sim.markSaved(1_700_000_000_000);
    expect(sim.toSave().savedAt).toBe(1_700_000_000_000);

    const reloaded = shippedClassWorld().sim;
    run(reloaded, 7);
    reloaded.restore(first);
    run(reloaded, 10);
    expect(reloaded.toSave().playTicks).toBe(50);
    reloaded.resetToNewCharacter();
    run(reloaded, 3);
    expect(reloaded.toSave()).toMatchObject({ playTicks: 3, savedAt: null });
  });
});

describe('Continue and New Game slot choice', () => {
  const ready = (slotId: SlotSummary['slotId'], savedAt: number | null): SlotSummary => ({
    slotId,
    kind: 'ready',
    level: 1,
    classId: null,
    classRarity: null,
    zoneId: 'town',
    gold: 0,
    savedAt,
    playTicks: 0,
  });

  it('continues the most recently saved slot, a migrated slot counting as oldest', () => {
    expect(continueSlot([ready('slot-1', null), ready('slot-2', 5), ready('slot-3', 3)])).toBe(
      'slot-2',
    );
    expect(continueSlot([ready('slot-1', null), { slotId: 'slot-2', kind: 'empty' }])).toBe(
      'slot-1',
    );
    expect(
      continueSlot([
        { slotId: 'slot-1', kind: 'corrupt' },
        { slotId: 'slot-2', kind: 'newer', version: 12 },
        { slotId: 'slot-3', kind: 'empty' },
      ]),
    ).toBeNull();
  });

  it('offers the first empty slot for a new game', () => {
    expect(firstFreeSlot([ready('slot-1', 1), { slotId: 'slot-2', kind: 'empty' }])).toBe('slot-2');
    expect(firstFreeSlot([ready('slot-1', 1), ready('slot-2', 2), ready('slot-3', 3)])).toBeNull();
  });
});

describe('export and import a save file', () => {
  const now = new Date('2026-12-15T06:30:00Z');

  it('exports a record that imports back unchanged', () => {
    const save = { ...freshCharacterSave(), gold: 77, savedAt: 5, playTicks: 900 };
    const text = exportSaveFile({ version: CHARACTER_SAVE_VERSION, data: save }, now);
    expect(JSON.parse(text)).toMatchObject({ game: 'journey-mmorpg-poc', format: 1 });
    const back = readSaveFile(text, rules);
    expect(back).toEqual({ ok: true, save, fromVersion: CHARACTER_SAVE_VERSION });
    // Local time, whatever the runner's time zone (CI runs in UTC).
    const pad = (value: number) => String(value).padStart(2, '0');
    const localStamp = [
      now.getFullYear(),
      pad(now.getMonth() + 1),
      pad(now.getDate()),
      pad(now.getHours()),
      pad(now.getMinutes()),
      pad(now.getSeconds()),
    ].join('-');
    expect(exportFileName('slot-2', now)).toBe(`journey-slot-2-${localStamp}.json`);
  });

  it('migrates an older file on import', () => {
    const text = exportSaveFile({ version: 8, data: version8Data() }, now);
    const back = readSaveFile(text, rules);
    if (!back.ok) throw new Error(back.reason);
    expect(back.fromVersion).toBe(8);
    expect(back.save).toMatchObject({ revision: 11, gold: 12, savedAt: null, playTicks: 0 });
  });

  it('refuses other files, newer saves, and damaged saves with a reason', () => {
    expect(readSaveFile('not json', rules)).toMatchObject({ ok: false });
    expect(readSaveFile('{"game":"other","format":1,"record":{}}', rules)).toEqual({
      ok: false,
      reason: 'The file is not a save file from this game.',
    });
    const newer = exportSaveFile({ version: 99, data: {} }, now);
    expect(readSaveFile(newer, rules)).toEqual({
      ok: false,
      reason: 'The save is from a newer version of the game.',
    });
    const damaged = exportSaveFile(
      { version: CHARACTER_SAVE_VERSION, data: { ...freshCharacterSave(), level: 3 } },
      now,
    );
    expect(readSaveFile(damaged, rules)).toEqual({
      ok: false,
      reason: 'The save in the file is damaged and cannot be used.',
    });
    expect(readSaveFile('x'.repeat(2_000_001), rules)).toEqual({
      ok: false,
      reason: 'The file is too large.',
    });
  });

  it('names the export after the local date and time, zero-padded', () => {
    // Built from local components, so this holds in any time zone.
    const local = new Date(2026, 0, 5, 9, 7, 3);
    expect(exportFileName('slot-1', local)).toBe('journey-slot-1-2026-01-05-09-07-03.json');
    const late = new Date(2026, 11, 31, 23, 59, 59);
    expect(exportFileName('slot-3', late)).toBe('journey-slot-3-2026-12-31-23-59-59.json');
  });

  it('refuses an oversized import by its byte size before it is read', () => {
    expect(importFileTooLarge({ size: SAVE_FILE_MAX_BYTES })).toBe(false);
    expect(importFileTooLarge({ size: SAVE_FILE_MAX_BYTES + 1 })).toBe(true);
    // Multi-byte characters: under the limit in characters, over it in bytes.
    const wide = '\u00e9'.repeat(SAVE_FILE_MAX_BYTES / 2 + 1);
    expect(wide.length).toBeLessThan(SAVE_FILE_MAX_BYTES);
    expect(readSaveFile(wide, rules)).toEqual({ ok: false, reason: 'The file is too large.' });
  });
});
