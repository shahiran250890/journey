import { describe, expect, it, vi } from 'vitest';
import { progressionRulesFromContent } from '../progression.ts';
import { loadShippedContent } from '../content/shipped.ts';
import {
  CHARACTER_SAVE_VERSION,
  CORRUPT_SAVE_BACKUP_SLOT,
  NEWER_SAVE_BACKUP_SLOT,
  SAVE_LIMITS,
  characterMigrations,
  clampCounter,
  freshCharacterSave,
  parseCharacterSave,
  readCharacterSlot,
} from './character.ts';
import { createMemoryKeyValueStore } from './memory.ts';
import { M0_SAVE_VERSION, m0Migrations, parseM0Save } from './m0.ts';
import { applyMigrations } from './migrate.ts';
import { createSaveStore } from './store.ts';

const content = loadShippedContent();

/** A current save with the version 7 fields taken out. */
function version6Fields(): Omit<
  ReturnType<typeof freshCharacterSave>,
  | 'class'
  | 'classChoicePending'
  | 'ground'
  | 'mana'
  | 'skillCooldowns'
  | 'savedAt'
  | 'playTicks'
  | 'mountGrade'
  | 'mounted'
  | 'hiddenDungeonOpen'
> {
  const save: Partial<ReturnType<typeof freshCharacterSave>> = freshCharacterSave();
  delete save.savedAt;
  delete save.playTicks;
  delete save.mana;
  delete save.skillCooldowns;
  delete save.class;
  delete save.classChoicePending;
  delete save.ground;
  delete save.mountGrade;
  delete save.mounted;
  delete save.hiddenDungeonOpen;
  return save as ReturnType<typeof version6Fields>;
}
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
    expect(migrated.version).toBe(11);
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
    expect(loaded?.revision).toBe(11);
    expect(loaded?.items).toEqual([]);
    expect(loaded?.gold).toBe(0);
    expect(loaded?.quests).toEqual([]);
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
    const original = { version: 12, data: { future: true, hp: 12 } };
    await backend.set('slot-1', original);
    const store = characterStore(backend);
    expect(await readCharacterSlot(store, 'slot-1')).toEqual({ kind: 'newer', version: 12 });
    expect(await backend.get('slot-1')).toEqual(original);
    expect(await backend.get(NEWER_SAVE_BACKUP_SLOT)).toEqual(original);
    expect(warn).not.toHaveBeenCalled();
    warn.mockRestore();
  });
});

describe('character save versions 5 to 7', () => {
  function store(backend = createMemoryKeyValueStore()) {
    return createSaveStore({
      backend,
      version: CHARACTER_SAVE_VERSION,
      migrations: characterMigrations,
      parse: (data) => parseCharacterSave(data, rules),
      backupNewerKey: NEWER_SAVE_BACKUP_SLOT,
    });
  }

  function v4Save(): Record<string, unknown> {
    const save: Record<string, unknown> = { ...freshCharacterSave(), revision: 4, hp: 37 };
    delete save.savedAt;
    delete save.playTicks;
    delete save.gold;
    delete save.quests;
    delete save.world;
    delete save.class;
    delete save.classChoicePending;
    delete save.ground;
    delete save.mana;
    delete save.skillCooldowns;
    delete save.mountGrade;
    delete save.mounted;
    delete save.hiddenDungeonOpen;
    return save;
  }

  it('migrates a version 4 character with no gold, no quests, and the boss unbeaten', async () => {
    expect(CHARACTER_SAVE_VERSION).toBe(11);
    const backend = createMemoryKeyValueStore();
    const old = v4Save();
    await backend.set('slot-1', { version: 4, data: old });
    const loaded = await readCharacterSlot(store(backend), 'slot-1');
    expect(loaded.kind).toBe('ready');
    if (loaded.kind !== 'ready') return;
    expect(loaded.repaired).toBe(true);
    expect(loaded.save.revision).toBe(11);
    expect(loaded.save.hp).toBe(37);
    expect(loaded.save.gold).toBe(0);
    expect(loaded.save.quests).toEqual([]);
    expect(loaded.save.world).toEqual({ bossDefeated: false, bossKills: 0, bossRespawnTicks: 0 });
    // The stored record is untouched until the game writes it back.
    expect(await backend.get('slot-1')).toEqual({ version: 4, data: old });
  });

  it('clamps out-of-range gold, quest progress, and boss kills and flags the repair', async () => {
    const backend = createMemoryKeyValueStore();
    await backend.set('slot-1', {
      version: CHARACTER_SAVE_VERSION,
      data: {
        ...freshCharacterSave(),
        gold: -50,
        quests: [{ id: 'example-slay-wolves', status: 'active', progress: 99_999 }],
        world: { bossDefeated: true, bossKills: 5_000_000, bossRespawnTicks: 9_000_000 },
      },
    });
    const loaded = await readCharacterSlot(store(backend), 'slot-1');
    if (loaded.kind !== 'ready') throw new Error(`expected ready, got ${loaded.kind}`);
    expect(loaded.repaired).toBe(true);
    expect(loaded.save.gold).toBe(0);
    expect(loaded.save.quests[0]?.progress).toBe(SAVE_LIMITS.questProgress);
    expect(loaded.save.world.bossKills).toBe(SAVE_LIMITS.bossKills);
    expect(loaded.save.world.bossRespawnTicks).toBe(SAVE_LIMITS.bossRespawnTicks);

    const clean = createMemoryKeyValueStore();
    await clean.set('slot-1', { version: CHARACTER_SAVE_VERSION, data: freshCharacterSave() });
    const fine = await readCharacterSlot(store(clean), 'slot-1');
    if (fine.kind !== 'ready') throw new Error('expected ready');
    expect(fine.repaired).toBe(false);
  });

  it('migrates a version 5 save with the boss alive and no respawn timer', async () => {
    const backend = createMemoryKeyValueStore();
    const v6 = version6Fields();
    const v5 = {
      ...v6,
      revision: 5,
      gold: 12,
      world: { bossDefeated: true, bossKills: 3 },
    };
    await backend.set('slot-1', { version: 5, data: v5 });
    const loaded = await readCharacterSlot(store(backend), 'slot-1');
    if (loaded.kind !== 'ready') throw new Error(`expected ready, got ${loaded.kind}`);
    expect(loaded.repaired).toBe(true);
    expect(loaded.save.revision).toBe(11);
    expect(loaded.save.gold).toBe(12);
    expect(loaded.save.world).toEqual({ bossDefeated: true, bossKills: 3, bossRespawnTicks: 0 });
  });

  it('rejects a quest log with duplicate ids or an unknown status', () => {
    const save = freshCharacterSave();
    expect(() =>
      parseCharacterSave(
        {
          ...save,
          quests: [
            { id: 'a', status: 'active', progress: 0 },
            { id: 'a', status: 'done', progress: 1 },
          ],
        },
        rules,
      ),
    ).toThrow();
    expect(() =>
      parseCharacterSave({ ...save, quests: [{ id: 'a', status: 'won', progress: 0 }] }, rules),
    ).toThrow();
  });

  it('reports a save with duplicate quest ids as corrupt and keeps a copy of it', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const backend = createMemoryKeyValueStore();
    const record = {
      version: CHARACTER_SAVE_VERSION,
      data: {
        ...freshCharacterSave(),
        quests: [
          { id: 'example-slay-wolves', status: 'active', progress: 3 },
          { id: 'example-slay-wolves', status: 'done', progress: 10 },
        ],
      },
    };
    await backend.set('slot-1', record);
    const withBackup = createSaveStore({
      backend,
      version: CHARACTER_SAVE_VERSION,
      migrations: characterMigrations,
      parse: (data) => parseCharacterSave(data, rules),
      backupNewerKey: NEWER_SAVE_BACKUP_SLOT,
      backupCorruptKey: CORRUPT_SAVE_BACKUP_SLOT,
    });
    expect(await readCharacterSlot(withBackup, 'slot-1')).toEqual({ kind: 'corrupt' });
    expect(await backend.get(CORRUPT_SAVE_BACKUP_SLOT)).toEqual(record);
    expect(await backend.get('slot-1')).toEqual(record);
    warn.mockRestore();
  });
});

describe('character save version 7', () => {
  function store(backend = createMemoryKeyValueStore()) {
    return createSaveStore({
      backend,
      version: CHARACTER_SAVE_VERSION,
      migrations: characterMigrations,
      parse: (data) => parseCharacterSave(data, rules),
      backupNewerKey: NEWER_SAVE_BACKUP_SLOT,
      backupCorruptKey: CORRUPT_SAVE_BACKUP_SLOT,
    });
  }

  const stone = {
    instanceId: 'item-1',
    baseId: 'class-change',
    name: 'Class Change',
    slot: 'consumable' as const,
    rarity: 'epic' as const,
    color: '#a35cff',
    lines: [],
    passive: null,
  };

  it('migrates a version 6 character to classless with no ground items', async () => {
    const rest = version6Fields();
    const v6 = { ...rest, revision: 6, gold: 40 };
    const backend = createMemoryKeyValueStore();
    await backend.set('slot-1', { version: 6, data: v6 });
    const loaded = await readCharacterSlot(store(backend), 'slot-1');
    if (loaded.kind !== 'ready') throw new Error(`expected ready, got ${loaded.kind}`);
    expect(loaded.repaired).toBe(true);
    expect(loaded.save.revision).toBe(11);
    expect(loaded.save.class).toBeNull();
    expect(loaded.save.classChoicePending).toBe(false);
    expect(loaded.save.ground).toEqual([]);
    expect(loaded.save.gold).toBe(40);
  });

  it('round-trips a class, a pending choice, a Class Change item, and ground items', async () => {
    const save = {
      ...freshCharacterSave(),
      class: { id: 'mage' as const, rarity: 'unique' as const },
      items: [stone],
      nextItemSerial: 3,
      ground: [
        {
          zoneId: 'dungeon',
          x: 4,
          y: 5,
          item: { ...stone, instanceId: 'item-2', rarity: 'legendary' as const },
          ticksLeft: 900,
        },
      ],
    };
    const backend = createMemoryKeyValueStore();
    await store(backend).save('slot-1', save);
    const loaded = await readCharacterSlot(store(backend), 'slot-1');
    if (loaded.kind !== 'ready') throw new Error(`expected ready, got ${loaded.kind}`);
    expect(loaded.repaired).toBe(false);
    expect(loaded.save).toEqual(save);
  });

  it('rejects a Class Change below Epic, with stats, or an unknown consumable', () => {
    const base = { ...freshCharacterSave(), nextItemSerial: 2 };
    expect(() =>
      parseCharacterSave({ ...base, items: [{ ...stone, rarity: 'rare' }] }, rules),
    ).toThrow(/Epic/);
    expect(() =>
      parseCharacterSave(
        { ...base, items: [{ ...stone, lines: [{ stat: 'STR', amount: 1, source: 'base' }] }] },
        rules,
      ),
    ).toThrow(/stats/);
    expect(() =>
      parseCharacterSave({ ...base, items: [{ ...stone, baseId: 'elixir' }] }, rules),
    ).toThrow(/consumable/);
    expect(() =>
      parseCharacterSave({ ...base, items: [{ ...stone, slot: 'weapon' }] }, rules),
    ).toThrow(/consumable/);
  });

  it('rejects ground items whose ids collide with the bag or the next serial', () => {
    const base = { ...freshCharacterSave(), items: [stone], nextItemSerial: 2 };
    const drop = { zoneId: 'town', x: 1, y: 1, item: stone, ticksLeft: 10 };
    expect(() => parseCharacterSave({ ...base, ground: [drop] }, rules)).toThrow(/duplicate/);
    expect(() =>
      parseCharacterSave(
        { ...base, ground: [{ ...drop, item: { ...stone, instanceId: 'item-9' } }] },
        rules,
      ),
    ).toThrow(/serial/);
  });

  it('clamps counters past 2^53 (1e308) instead of rejecting the save (QA leftover d)', async () => {
    const backend = createMemoryKeyValueStore();
    await backend.set('slot-1', {
      version: CHARACTER_SAVE_VERSION,
      data: {
        ...freshCharacterSave(),
        gold: 1e308,
        quests: [{ id: 'example-slay-wolves', status: 'active', progress: 1e308 }],
        world: { bossDefeated: true, bossKills: 1e308, bossRespawnTicks: 1e308 },
        ground: [
          {
            zoneId: 'town',
            x: 1,
            y: 1,
            item: stone,
            ticksLeft: 1e308,
          },
        ],
        items: [],
        nextItemSerial: 5,
      },
    });
    const loaded = await readCharacterSlot(store(backend), 'slot-1');
    if (loaded.kind !== 'ready') throw new Error(`expected ready, got ${loaded.kind}`);
    expect(loaded.repaired).toBe(true);
    expect(loaded.save.gold).toBe(SAVE_LIMITS.gold);
    expect(loaded.save.quests[0]?.progress).toBe(SAVE_LIMITS.questProgress);
    expect(loaded.save.world.bossKills).toBe(SAVE_LIMITS.bossKills);
    expect(loaded.save.world.bossRespawnTicks).toBe(SAVE_LIMITS.bossRespawnTicks);
    expect(loaded.save.ground[0]?.ticksLeft).toBe(SAVE_LIMITS.groundTicksLeft);
    // Fractions and NaN-like junk are floored or zeroed too.
    expect(clampCounter(1.5, 10)).toBe(1);
    expect(clampCounter(Number.NaN, 10)).toBe(0);
    expect(clampCounter(-Infinity, 10)).toBe(0);
    expect(clampCounter(Infinity, 10)).toBe(10);
  });

  it('migrates a version 7 save to a full mana bar and no cooldowns (M6 QA)', async () => {
    const v7: Partial<ReturnType<typeof freshCharacterSave>> = {
      ...freshCharacterSave(),
      class: { id: 'warrior', rarity: 'rare' },
    };
    delete v7.mana;
    delete v7.skillCooldowns;
    delete v7.savedAt;
    delete v7.playTicks;
    delete v7.mountGrade;
    delete v7.mounted;
    delete v7.hiddenDungeonOpen;
    const backend = createMemoryKeyValueStore();
    await backend.set('slot-1', { version: 7, data: { ...v7, revision: 7 } });
    const loaded = await readCharacterSlot(store(backend), 'slot-1');
    if (loaded.kind !== 'ready') throw new Error(`expected ready, got ${loaded.kind}`);
    expect(loaded.save.revision).toBe(11);
    // The bar is clamped to the real maximum when the game applies the save.
    expect(loaded.save.mana).toBe(SAVE_LIMITS.mana);
    expect(loaded.save.skillCooldowns).toEqual({});
    expect(loaded.save.class).toEqual({ id: 'warrior', rarity: 'rare' });
  });

  it('round-trips mana and cooldowns, and clamps junk ones (M6 QA)', async () => {
    const save = { ...freshCharacterSave(), mana: 12.5, skillCooldowns: { cleave: 40 } };
    const backend = createMemoryKeyValueStore();
    await store(backend).save('slot-1', save);
    const loaded = await readCharacterSlot(store(backend), 'slot-1');
    if (loaded.kind !== 'ready') throw new Error(`expected ready, got ${loaded.kind}`);
    expect(loaded.save).toEqual(save);

    const many = Object.fromEntries(
      Array.from({ length: 20 }, (_, index) => [`skill-${index}`, 10 + index]),
    );
    const junk = parseCharacterSave(
      {
        ...freshCharacterSave(),
        mana: 1e308,
        skillCooldowns: { ...many, huge: 1e308, gone: 0, negative: -5 },
      },
      rules,
    );
    expect(junk.mana).toBe(SAVE_LIMITS.mana);
    const kept = Object.entries(junk.skillCooldowns);
    expect(kept.length).toBe(SAVE_LIMITS.skillCooldowns);
    for (const [, ticks] of kept) {
      expect(ticks).toBeGreaterThan(0);
      expect(ticks).toBeLessThanOrEqual(SAVE_LIMITS.skillCooldownTicks);
    }
    expect(junk.skillCooldowns.gone).toBeUndefined();
    expect(junk.skillCooldowns.negative).toBeUndefined();
    expect(parseCharacterSave({ ...freshCharacterSave(), mana: -3 }, rules).mana).toBe(0);
    const huge = parseCharacterSave(
      { ...freshCharacterSave(), skillCooldowns: { huge: 1e308 } },
      rules,
    );
    expect(huge.skillCooldowns.huge).toBe(SAVE_LIMITS.skillCooldownTicks);
  });

  it('trims an oversized ground list to the newest 64 instead of rejecting it (M6 QA)', async () => {
    const drops = Array.from({ length: 70 }, (_, index) => ({
      zoneId: 'town',
      x: 1,
      y: 1,
      item: { ...stone, instanceId: `item-${index + 1}` },
      ticksLeft: 100,
    }));
    const backend = createMemoryKeyValueStore();
    await backend.set('slot-1', {
      version: CHARACTER_SAVE_VERSION,
      data: { ...freshCharacterSave(), ground: drops, nextItemSerial: 80 },
    });
    const loaded = await readCharacterSlot(store(backend), 'slot-1');
    if (loaded.kind !== 'ready') throw new Error(`expected ready, got ${loaded.kind}`);
    expect(loaded.save.ground).toHaveLength(64);
    expect(loaded.save.ground[0]?.item.instanceId).toBe('item-7');
    expect(loaded.save.ground.at(-1)?.item.instanceId).toBe('item-70');
  });

  it('quarantine copies the raw record to the corrupt slot at once (QA leftover e)', async () => {
    const backend = createMemoryKeyValueStore();
    const record = {
      version: CHARACTER_SAVE_VERSION,
      data: { ...freshCharacterSave(), zoneId: 'nowhere' },
    };
    await backend.set('slot-1', record);
    const saves = store(backend);
    expect(await saves.quarantine?.('slot-1')).toBe(true);
    expect(await backend.get(CORRUPT_SAVE_BACKUP_SLOT)).toEqual(record);
    expect(await backend.get('slot-1')).toEqual(record);
    expect(await saves.quarantine?.('slot-2')).toBe(false);
  });
});
