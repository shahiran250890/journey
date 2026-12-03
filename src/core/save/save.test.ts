import { describe, expect, it, vi } from 'vitest';
import { progressionRulesFromContent } from '../progression.ts';
import { loadShippedContent } from '../content/shipped.ts';
import {
  CHARACTER_SAVE_VERSION,
  NEWER_SAVE_BACKUP_SLOT,
  characterMigrations,
  freshCharacterSave,
  parseCharacterSave,
  readCharacterSlot,
} from './character.ts';
import { createMemoryKeyValueStore } from './memory.ts';
import { M0_SAVE_VERSION, m0Migrations, parseM0Save } from './m0.ts';
import { applyMigrations } from './migrate.ts';
import { createSaveStore } from './store.ts';

const content = loadShippedContent();
const rules = progressionRulesFromContent(content.progression, content.combat.feedbackTicks);

const version = 1;

describe('save migrations', () => {
  it('runs the migration hook when the stored version is older', () => {
    let calls = 0;
    const migrated = applyMigrations(
      { version: 0, data: { legacy: true } },
      [
        {
          fromVersion: 0,
          toVersion: 1,
          migrate(data) {
            calls += 1;
            expect(data).toEqual({ legacy: true });
            return { revision: 1, placeholder: true };
          },
        },
      ],
      version,
    );
    expect(calls).toBe(1);
    expect(migrated).toEqual({ version: 1, data: { revision: 1, placeholder: true } });
  });

  it('upgrades an empty version 0 record into the milestone 0 stub', () => {
    const result = applyMigrations({ version: 0, data: {} }, m0Migrations, M0_SAVE_VERSION);
    expect(result.version).toBe(1);
    expect(parseM0Save(result.data)).toEqual({ revision: 1, placeholder: true });
  });

  it('refuses a save newer than this client and a missing step', () => {
    expect(() => applyMigrations({ version: 2, data: {} }, [], version)).toThrow(/newer/);
    expect(() => applyMigrations({ version: 0, data: {} }, [], version)).toThrow(/migration/);
  });
});

describe('save store', () => {
  it('round-trips the current version without calling the migration hook', async () => {
    let calls = 0;
    const store = createSaveStore({
      backend: createMemoryKeyValueStore(),
      version,
      migrations: [
        {
          fromVersion: 0,
          toVersion: 1,
          migrate() {
            calls += 1;
            return { revision: 1, placeholder: true };
          },
        },
      ],
      parse(data) {
        if (
          typeof data !== 'object' ||
          data === null ||
          !('revision' in data) ||
          data.revision !== 1
        ) {
          throw new Error('invalid save');
        }
        return { revision: 1 as const, placeholder: true as const };
      },
    });

    expect(await store.load('slot-1')).toBeNull();
    await store.save('slot-1', { revision: 1, placeholder: true });
    expect(await store.load('slot-1')).toEqual({ revision: 1, placeholder: true });
    expect(calls).toBe(0);
    await store.clear('slot-1');
    expect(await store.load('slot-1')).toBeNull();
  });

  it('migrates a version 0 record the first time it is loaded', async () => {
    const backend = createMemoryKeyValueStore();
    await backend.set('slot-1', { version: 0, data: { legacy: true } });
    const store = createSaveStore({
      backend,
      version,
      migrations: [
        {
          fromVersion: 0,
          toVersion: 1,
          migrate: () => ({ revision: 1, placeholder: true }),
        },
      ],
      parse: (data) => {
        if (typeof data !== 'object' || data === null || !('placeholder' in data)) {
          throw new Error('invalid save');
        }
        return { revision: 1 as const, placeholder: true as const };
      },
    });
    expect(await store.load('slot-1')).toEqual({ revision: 1, placeholder: true });
  });
});

describe('character save', () => {
  function characterStore(backend = createMemoryKeyValueStore()) {
    return createSaveStore({
      backend,
      version: CHARACTER_SAVE_VERSION,
      migrations: characterMigrations,
      parse: (data) => parseCharacterSave(data, rules),
      backupNewerKey: NEWER_SAVE_BACKUP_SLOT,
    });
  }

  it('round-trips the current character version', async () => {
    const store = characterStore();
    const save = {
      ...freshCharacterSave(),
      level: 2,
      xp: 100,
      allocated: { STR: 3, AGI: 0, INT: 0, VIT: 0, DEX: 0, LUK: 0 },
      unspent: 2,
      zoneId: 'overworld',
      x: 4.5,
      y: 6,
      style: 'ranged' as const,
      placed: true,
    };
    await store.save('slot-1', save);
    expect(await store.load('slot-1')).toEqual(save);
  });

  it('migrates a version 0 record and an M0 stub into a fresh character', async () => {
    const fromLegacy = createMemoryKeyValueStore();
    await fromLegacy.set('slot-1', { version: 0, data: { legacy: true } });
    expect(await characterStore(fromLegacy).load('slot-1')).toEqual(freshCharacterSave());

    const fromStub = createMemoryKeyValueStore();
    await fromStub.set('slot-1', { version: 1, data: { revision: 1, placeholder: true } });
    expect(await characterStore(fromStub).load('slot-1')).toEqual(freshCharacterSave());

    const migrated = applyMigrations(
      { version: 0, data: {} },
      characterMigrations,
      CHARACTER_SAVE_VERSION,
    );
    expect(migrated.version).toBe(4);
    expect(parseCharacterSave(migrated.data, rules)).toEqual(freshCharacterSave());
  });

  it('migrates a version 3 character to an empty inventory and round-trips gear', async () => {
    const v3 = {
      revision: 3 as const,
      level: 2,
      xp: 100,
      baseStats: { STR: 10, AGI: 10, INT: 10, VIT: 10, DEX: 10, LUK: 10 },
      allocated: { STR: 5, AGI: 0, INT: 0, VIT: 0, DEX: 0, LUK: 0 },
      unspent: 0,
      zoneId: 'town',
      x: 1,
      y: 2,
      style: 'melee' as const,
      placed: true,
      hp: 40,
      alive: true,
    };
    const backend = createMemoryKeyValueStore();
    await backend.set('slot-1', { version: 3, data: v3 });
    const loaded = await characterStore(backend).load('slot-1');
    expect(loaded?.revision).toBe(4);
    expect(loaded?.items).toEqual([]);
    expect(loaded?.equipment).toEqual({
      weapon: null,
      armour: null,
      helmet: null,
      boots: null,
      accessory: null,
      artifact: null,
    });
    expect(loaded?.level).toBe(2);
    expect(loaded?.hp).toBe(40);

    const sword = {
      instanceId: 'item-1',
      baseId: 'iron-sword',
      name: 'Iron Sword',
      slot: 'weapon' as const,
      rarity: 'rare' as const,
      color: '#4c9dff',
      lines: [{ stat: 'STR' as const, amount: 5, source: 'base' as const }],
      passive: null,
    };
    const geared = {
      ...loaded!,
      items: [sword],
      equipment: { ...loaded!.equipment, weapon: 'item-1' },
      nextItemSerial: 2,
    };
    const round = createMemoryKeyValueStore();
    const store = characterStore(round);
    await store.save('slot-1', geared);
    expect(await store.load('slot-1')).toEqual(geared);
  });

  it('falls back to a fresh character when the save is corrupt', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const backend = createMemoryKeyValueStore();
    const broken = {
      version: 3,
      data: { ...freshCharacterSave(), level: 4, xp: 0, unspent: 0 },
    };
    await backend.set('slot-1', broken);
    const store = characterStore(backend);
    expect(await readCharacterSlot(store, 'slot-1')).toEqual({ kind: 'corrupt' });
    expect(await backend.get('slot-1')).toEqual(broken);
    expect(warn).toHaveBeenCalled();
    expect(String(warn.mock.calls[0]?.[0])).toMatch(/corrupt/i);
    warn.mockRestore();
  });

  it('leaves a newer save untouched instead of treating it as corrupt', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const backend = createMemoryKeyValueStore();
    const original = { version: 9, data: { future: true, hp: 12 } };
    await backend.set('slot-1', original);
    const store = characterStore(backend);
    expect(await readCharacterSlot(store, 'slot-1')).toEqual({ kind: 'newer', version: 9 });
    expect(await backend.get('slot-1')).toEqual(original);
    expect(await backend.get(NEWER_SAVE_BACKUP_SLOT)).toEqual(original);
    expect(warn).not.toHaveBeenCalled();
    warn.mockRestore();
  });
});
