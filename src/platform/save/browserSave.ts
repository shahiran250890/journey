import type { ProgressionRules } from '../../core/progression.ts';
import {
  CHARACTER_SAVE_VERSION,
  characterMigrations,
  NEWER_SAVE_BACKUP_SLOT,
  CORRUPT_SAVE_BACKUP_SLOT,
  parseCharacterSave,
  type CharacterSave,
} from '../../core/save/character.ts';
import { createMemoryKeyValueStore } from '../../core/save/memory.ts';
import { createSaveStore } from '../../core/save/store.ts';
import type { SaveStore } from '../../core/save/types.ts';
import { createIndexedDbKeyValueStore } from './indexeddb.ts';

export async function createBrowserSaveStore(
  rules: ProgressionRules,
): Promise<SaveStore<CharacterSave>> {
  const options = {
    version: CHARACTER_SAVE_VERSION,
    migrations: characterMigrations,
    parse: (data: unknown) => parseCharacterSave(data, rules),
    backupNewerKey: NEWER_SAVE_BACKUP_SLOT,
    backupCorruptKey: CORRUPT_SAVE_BACKUP_SLOT,
  };
  if (typeof indexedDB === 'undefined') {
    return createSaveStore({ ...options, backend: createMemoryKeyValueStore() });
  }
  try {
    const backend = await createIndexedDbKeyValueStore();
    return createSaveStore({ ...options, backend });
  } catch (error) {
    console.warn('IndexedDB is unavailable. Saves are in memory only.', error);
    return createSaveStore({ ...options, backend: createMemoryKeyValueStore() });
  }
}
