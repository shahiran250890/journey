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
  clear(slotId: string): Promise<void>;
}
