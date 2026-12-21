import type { ProgressionRules } from '../progression.ts';
import {
  CHARACTER_SAVE_VERSION,
  SAVE_SLOT_IDS,
  characterMigrations,
  parseCharacterSave,
  readCharacterSlot,
  type CharacterSave,
  type SaveSlotId,
} from './character.ts';
import { NewerSaveError, applyMigrations } from './migrate.ts';
import type { SaveStore, VersionedRecord } from './types.ts';

/** What the title screen shows for one slot. */
export type SlotSummary =
  | { slotId: SaveSlotId; kind: 'empty' }
  | { slotId: SaveSlotId; kind: 'corrupt' }
  | { slotId: SaveSlotId; kind: 'newer'; version: number }
  | {
      slotId: SaveSlotId;
      kind: 'ready';
      level: number;
      classId: string | null;
      classRarity: string | null;
      zoneId: string;
      gold: number;
      savedAt: number | null;
      playTicks: number;
    };

export function summarizeSave(slotId: SaveSlotId, save: CharacterSave): SlotSummary {
  return {
    slotId,
    kind: 'ready',
    level: save.level,
    classId: save.class?.id ?? null,
    classRarity: save.class?.rarity ?? null,
    zoneId: save.zoneId,
    gold: save.gold,
    savedAt: save.savedAt,
    playTicks: save.playTicks,
  };
}

/**
 * Reads all three slots for the title screen. A slot itself is never
 * rewritten here; as with any load, a newer or unreadable record is copied to
 * that slot's backup key.
 */
export async function readSlotSummaries(store: SaveStore<CharacterSave>): Promise<SlotSummary[]> {
  const out: SlotSummary[] = [];
  for (const slotId of SAVE_SLOT_IDS) {
    const loaded = await readCharacterSlot(store, slotId);
    if (loaded.kind === 'ready') out.push(summarizeSave(slotId, loaded.save));
    else if (loaded.kind === 'newer') out.push({ slotId, kind: 'newer', version: loaded.version });
    else out.push({ slotId, kind: loaded.kind });
  }
  return out;
}

/**
 * The slot Continue opens: the most recently saved playable slot. A slot
 * migrated from version 8 has no save time yet and counts as oldest; ties go
 * to the lowest slot number. Null when no slot can be continued.
 */
export function continueSlot(summaries: readonly SlotSummary[]): SaveSlotId | null {
  let best: { slotId: SaveSlotId; savedAt: number } | null = null;
  for (const summary of summaries) {
    if (summary.kind !== 'ready') continue;
    const savedAt = summary.savedAt ?? -1;
    if (best === null || savedAt > best.savedAt) best = { slotId: summary.slotId, savedAt };
  }
  return best?.slotId ?? null;
}

/** The first empty slot, for New Game; null when all three are used. */
export function firstFreeSlot(summaries: readonly SlotSummary[]): SaveSlotId | null {
  return summaries.find((summary) => summary.kind === 'empty')?.slotId ?? null;
}

/** Marks an exported file so an import can tell it from any other JSON. */
export const SAVE_FILE_GAME = 'journey-mmorpg-poc';
export const SAVE_FILE_FORMAT = 1;

export interface SaveFile {
  game: typeof SAVE_FILE_GAME;
  format: typeof SAVE_FILE_FORMAT;
  exportedAt: string;
  record: VersionedRecord;
}

/** The text of an export file for a stored record (as written, any version). */
export function exportSaveFile(record: VersionedRecord, now: Date): string {
  const file: SaveFile = {
    game: SAVE_FILE_GAME,
    format: SAVE_FILE_FORMAT,
    exportedAt: now.toISOString(),
    record,
  };
  return `${JSON.stringify(file, null, 2)}\n`;
}

/**
 * Names an export after the slot and the player's local date and time, e.g.
 * journey-slot-1-2026-12-15-16-02-06.json.
 */
export function exportFileName(slotId: SaveSlotId, now: Date): string {
  const pad = (value: number) => String(value).padStart(2, '0');
  const stamp = [
    now.getFullYear(),
    pad(now.getMonth() + 1),
    pad(now.getDate()),
    pad(now.getHours()),
    pad(now.getMinutes()),
    pad(now.getSeconds()),
  ].join('-');
  return `journey-${slotId}-${stamp}.json`;
}

/** True when a chosen import file is over the size limit, checked before it is read. */
export function importFileTooLarge(file: { size: number }): boolean {
  return file.size > SAVE_FILE_MAX_BYTES;
}

/** Export files are small; anything far bigger is not one of ours. */
export const SAVE_FILE_MAX_BYTES = 2_000_000;

export type ImportResult =
  { ok: true; save: CharacterSave; fromVersion: number } | { ok: false; reason: string };

/**
 * Checks an import file the same way a load checks a slot: older versions are
 * migrated, out-of-range numbers clamped, and anything else is refused with a
 * reason the player can read. Nothing is written here.
 */
export function readSaveFile(
  text: string,
  rules: ProgressionRules,
  /** Extra check on the parsed save; returns a reason to refuse it, or null. */
  check?: (save: CharacterSave) => string | null,
): ImportResult {
  // Bytes, not characters: a multi-byte character counts more than once.
  if (new TextEncoder().encode(text).byteLength > SAVE_FILE_MAX_BYTES) {
    return { ok: false, reason: 'The file is too large.' };
  }
  let file: unknown;
  try {
    file = JSON.parse(text);
  } catch {
    return { ok: false, reason: 'The file is not a save file (not JSON).' };
  }
  if (
    typeof file !== 'object' ||
    file === null ||
    (file as { game?: unknown }).game !== SAVE_FILE_GAME ||
    typeof (file as { record?: unknown }).record !== 'object' ||
    (file as { record?: unknown }).record === null
  ) {
    return { ok: false, reason: 'The file is not a save file from this game.' };
  }
  if ((file as { format?: unknown }).format !== SAVE_FILE_FORMAT) {
    return { ok: false, reason: 'The save file format is not supported.' };
  }
  const record = (file as { record: { version?: unknown; data?: unknown } }).record;
  if (typeof record.version !== 'number' || !('data' in record)) {
    return { ok: false, reason: 'The save file has no version.' };
  }
  let save: CharacterSave;
  try {
    const migrated = applyMigrations(
      { version: record.version, data: record.data },
      characterMigrations,
      CHARACTER_SAVE_VERSION,
    );
    save = parseCharacterSave(migrated.data, rules);
  } catch (error) {
    if (error instanceof NewerSaveError) {
      return { ok: false, reason: 'The save is from a newer version of the game.' };
    }
    return { ok: false, reason: 'The save in the file is damaged and cannot be used.' };
  }
  // A save this build cannot run (unknown zone, item, quest, class...) is
  // damaged too: loading it would replace the slot with a fresh character.
  if (check) {
    const reason = check(save);
    if (reason) return { ok: false, reason };
  }
  return { ok: true, save, fromVersion: record.version };
}
