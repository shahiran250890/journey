import { NewerSaveError, applyMigrations } from './migrate.ts';
import type { KeyValueStore, Migration, SaveStore, VersionedRecord } from './types.ts';

export interface SaveStoreOptions<T> {
  backend: KeyValueStore;
  version: number;
  migrations: readonly Migration[];
  parse: (data: unknown) => T;
  /**
   * When a newer record is loaded, copy it here once. The original slot is
   * not rewritten. A function gives each slot its own backup key.
   */
  backupNewerKey?: string | ((slotId: string) => string);
  /**
   * When a record cannot be read (bad shape, failed migration, or rejected by
   * the parser), copy it here at once, during the load that found it, before
   * the caller starts fresh. Overwrites an older backup. A function gives
   * each slot its own backup key.
   */
  backupCorruptKey?: string | ((slotId: string) => string);
}

function keyFor(
  key: string | ((slotId: string) => string) | undefined,
  slotId: string,
): string | undefined {
  return typeof key === 'function' ? key(slotId) : key;
}

function isVersionedRecord(value: unknown): value is VersionedRecord {
  return (
    typeof value === 'object' &&
    value !== null &&
    'version' in value &&
    typeof value.version === 'number' &&
    'data' in value
  );
}

/** JSON with sorted keys, so two records compare by value, not key order. */
export function canonicalJson(value: unknown): string {
  return JSON.stringify(value, (_key, item: unknown) => {
    if (item === null || typeof item !== 'object' || Array.isArray(item)) return item;
    const sorted: Record<string, unknown> = {};
    for (const key of Object.keys(item).sort()) {
      sorted[key] = (item as Record<string, unknown>)[key];
    }
    return sorted;
  });
}

export function createSaveStore<T>(options: SaveStoreOptions<T>): SaveStore<T> {
  const loadChecked = async (slotId: string): Promise<{ data: T; repaired: boolean } | null> => {
    const raw = await options.backend.get(slotId);
    if (raw == null) return null;
    const newerKey = keyFor(options.backupNewerKey, slotId);
    if (isVersionedRecord(raw) && raw.version > options.version && newerKey) {
      const existing = await options.backend.get(newerKey);
      if (existing == null) await options.backend.set(newerKey, raw);
    }
    let migrated: VersionedRecord;
    let data: T;
    try {
      if (!isVersionedRecord(raw)) throw new Error('invalid save record');
      migrated = applyMigrations(raw, options.migrations, options.version);
      data = options.parse(migrated.data);
    } catch (error) {
      const corruptKey = keyFor(options.backupCorruptKey, slotId);
      if (!(error instanceof NewerSaveError) && corruptKey) {
        await options.backend.set(corruptKey, raw);
      }
      throw error;
    }
    // Migrated, or a value was clamped by the parser: the stored copy is stale.
    const repaired =
      migrated.version !== raw.version || canonicalJson(data) !== canonicalJson(raw.data);
    return { data, repaired };
  };
  return {
    async load(slotId) {
      const checked = await loadChecked(slotId);
      return checked ? checked.data : null;
    },
    loadChecked,
    async save(slotId, data) {
      const parsed = options.parse(data);
      await options.backend.set(slotId, { version: options.version, data: parsed });
    },
    async clear(slotId) {
      await options.backend.delete(slotId);
    },
    async quarantine(slotId) {
      const corruptKey = keyFor(options.backupCorruptKey, slotId);
      if (!corruptKey) return false;
      const raw = await options.backend.get(slotId);
      if (raw == null) return false;
      await options.backend.set(corruptKey, raw);
      return true;
    },
    async readRaw(slotId) {
      return options.backend.get(slotId);
    },
  };
}
