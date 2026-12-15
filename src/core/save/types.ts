export interface KeyValueStore {
  get(key: string): Promise<unknown>;
  set(key: string, value: unknown): Promise<void>;
  delete(key: string): Promise<void>;
}

export interface Migration {
  fromVersion: number;
  toVersion: number;
  migrate: (data: unknown) => unknown;
}

export interface VersionedRecord {
  version: number;
  data: unknown;
}

export interface SaveStore<T> {
  load(slotId: string): Promise<T | null>;
  /**
   * Like load, and also says whether the stored record had to be migrated
   * or clamped on the way in, so the caller can write the clean copy back.
   */
  loadChecked?(slotId: string): Promise<{ data: T; repaired: boolean } | null>;
  save(slotId: string, data: T): Promise<void>;
  /**
   * Copies the raw record in this slot to the corrupt-save backup key right
   * away (when one is configured). For a record that parsed but could not be
   * used. Resolves false when there is nothing to copy or no backup key.
   */
  quarantine?(slotId: string): Promise<boolean>;
  clear(slotId: string): Promise<void>;
  /** The stored record exactly as written (for export), or null. */
  readRaw?(slotId: string): Promise<unknown>;
}
