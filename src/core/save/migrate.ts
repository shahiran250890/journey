import type { Migration, VersionedRecord } from './types.ts';

/** The stored record is newer than this build. Callers must not overwrite it. */
export class NewerSaveError extends Error {
  readonly version: number;

  constructor(version: number) {
    super(`save version ${version} is newer than this client`);
    this.name = 'NewerSaveError';
    this.version = version;
  }
}

export function applyMigrations(
  record: VersionedRecord,
  migrations: readonly Migration[],
  targetVersion: number,
): VersionedRecord {
  if (!Number.isInteger(record.version)) throw new Error('save version must be an integer');
  if (record.version > targetVersion) {
    throw new NewerSaveError(record.version);
  }
  let current = record;
  let guard = 0;
  while (current.version < targetVersion) {
    const step = migrations.find((migration) => migration.fromVersion === current.version);
    if (!step || step.toVersion !== current.version + 1) {
      throw new Error(`no migration from version ${current.version}`);
    }
    current = { version: step.toVersion, data: step.migrate(current.data) };
    guard += 1;
    if (guard > 32) throw new Error('migration did not reach the target version');
  }
  return current;
}
