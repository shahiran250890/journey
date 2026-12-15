import { useEffect, useRef, useState } from 'preact/hooks';
import type { CharacterSave, SaveSlotId } from '../core/save/character.ts';
import {
  continueSlot,
  importFileTooLarge,
  type ImportResult,
  type SlotSummary,
} from '../core/save/slots.ts';
import { slotCharacter, slotDetails, slotName } from './slotText.ts';

export interface TitleActions {
  tickHz: number;
  disclosures: readonly string[];
  /** Re-reads every slot. */
  readSlots: () => Promise<SlotSummary[]>;
  /** Opens a stored character. */
  onPlay: (slotId: SaveSlotId) => void;
  /** Erases the slot (after the player confirmed) and starts a new character there. */
  onNewGame: (slotId: SaveSlotId) => void;
  onExport: (slotId: SaveSlotId) => Promise<void>;
  /** Checks an import file and migrates it, without writing anything. */
  onReadImport: (text: string) => ImportResult;
  onImport: (slotId: SaveSlotId, save: CharacterSave) => Promise<void>;
  onDelete: (slotId: SaveSlotId) => Promise<void>;
}

type Confirm =
  | { kind: 'new-game'; slot: SlotSummary }
  | { kind: 'import'; slot: SlotSummary; save: CharacterSave; fromVersion: number }
  | { kind: 'delete'; slot: SlotSummary };

function used(slot: SlotSummary): boolean {
  return slot.kind !== 'empty';
}

export function TitleScreen(props: TitleActions) {
  const [slots, setSlots] = useState<SlotSummary[] | null>(null);
  const [picking, setPicking] = useState(false);
  const [confirm, setConfirm] = useState<Confirm | null>(null);
  const [status, setStatus] = useState<{ text: string; error: boolean } | null>(null);
  const importTarget = useRef<SaveSlotId | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);

  const refresh = () =>
    props.readSlots().then(setSlots, (error: unknown) => {
      console.error(error);
      setStatus({ text: 'The save slots could not be read.', error: true });
    });
  useEffect(() => {
    void refresh();
  }, []);
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.code !== 'Escape') return;
      if (confirm) setConfirm(null);
      else if (picking) setPicking(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [confirm, picking]);

  if (!slots) {
    return (
      <main className="title-screen" aria-busy="true">
        <p className="title-loading">Reading saves…</p>
      </main>
    );
  }
  const resume = continueSlot(slots);
  const resumeSlot = slots.find((slot) => slot.slotId === resume);

  const chooseNewGameSlot = (slot: SlotSummary) => {
    if (used(slot)) setConfirm({ kind: 'new-game', slot });
    else props.onNewGame(slot.slotId);
  };
  const pickImport = (slotId: SaveSlotId) => {
    importTarget.current = slotId;
    setStatus(null);
    fileInput.current?.click();
  };
  const onFile = async (event: Event) => {
    const input = event.currentTarget as HTMLInputElement;
    const file = input.files?.[0];
    input.value = '';
    const slotId = importTarget.current;
    const slot = slots.find((entry) => entry.slotId === slotId);
    if (!file || !slot) return;
    // Refuse an oversized file by its byte size before reading it into memory.
    if (importFileTooLarge(file)) {
      setStatus({ text: 'Import failed: The file is too large.', error: true });
      return;
    }
    const result = props.onReadImport(await file.text());
    if (!result.ok) {
      setStatus({ text: `Import failed: ${result.reason}`, error: true });
      return;
    }
    if (used(slot)) {
      setConfirm({ kind: 'import', slot, save: result.save, fromVersion: result.fromVersion });
      return;
    }
    await finishImport(slot.slotId, result.save, result.fromVersion);
  };
  const finishImport = async (slotId: SaveSlotId, save: CharacterSave, fromVersion: number) => {
    try {
      await props.onImport(slotId, save);
      const migrated = fromVersion < 9 ? ` (updated from save version ${fromVersion})` : '';
      setStatus({ text: `Imported into ${slotName(slotId)}${migrated}.`, error: false });
    } catch (error) {
      console.error(error);
      setStatus({ text: 'Import failed: the save could not be stored.', error: true });
    }
    setConfirm(null);
    await refresh();
  };
  const exportSlot = async (slotId: SaveSlotId) => {
    try {
      await props.onExport(slotId);
      setStatus({ text: `Exported ${slotName(slotId)} as a save file.`, error: false });
    } catch (error) {
      console.error(error);
      setStatus({ text: 'Export failed.', error: true });
    }
  };

  return (
    <main className="title-screen" aria-label="Title screen">
      <div className="title-card">
        <p className="title-kicker">Single-player proof of concept</p>
        <h1 className="title-name">Browser MMORPG</h1>
        <div className="title-actions">
          <button
            type="button"
            className="title-primary"
            disabled={!resume}
            onClick={() => resume && props.onPlay(resume)}
          >
            Continue
            {resumeSlot && resumeSlot.kind === 'ready' ? (
              <span className="title-sub">
                {slotName(resumeSlot.slotId)} · {slotCharacter(resumeSlot)}
              </span>
            ) : (
              <span className="title-sub">No saved character yet</span>
            )}
          </button>
          <button
            type="button"
            className="title-secondary"
            aria-pressed={picking}
            onClick={() => setPicking(!picking)}
          >
            New Game
            <span className="title-sub">
              {picking ? 'Choose a slot below' : 'Start a classless level 1 character'}
            </span>
          </button>
        </div>

        <section className="slot-list" aria-label="Save slots">
          <h2>{picking ? 'Choose a slot for the new character' : 'Save slots'}</h2>
          {slots.map((slot) => (
            <article
              key={slot.slotId}
              className={`slot-card slot-${slot.kind}`}
              aria-label={slotName(slot.slotId)}
            >
              <div className="slot-text">
                <p className="slot-heading">
                  <span className="slot-number">{slotName(slot.slotId)}</span>
                  <span className="slot-character">{slotCharacter(slot)}</span>
                </p>
                {slotDetails(slot, props.tickHz).map((line) => (
                  <p key={line} className="slot-detail">
                    {line}
                  </p>
                ))}
              </div>
              <div className="slot-buttons">
                {picking ? (
                  <button type="button" onClick={() => chooseNewGameSlot(slot)}>
                    {used(slot) ? 'Overwrite…' : 'Start here'}
                  </button>
                ) : (
                  <>
                    {slot.kind === 'ready' ? (
                      <button type="button" onClick={() => props.onPlay(slot.slotId)}>
                        Play
                      </button>
                    ) : null}
                    {used(slot) ? (
                      <button type="button" onClick={() => void exportSlot(slot.slotId)}>
                        Export
                      </button>
                    ) : null}
                    <button type="button" onClick={() => pickImport(slot.slotId)}>
                      Import
                    </button>
                    {used(slot) ? (
                      <button
                        type="button"
                        className="slot-danger"
                        onClick={() => setConfirm({ kind: 'delete', slot })}
                      >
                        Delete
                      </button>
                    ) : null}
                  </>
                )}
              </div>
            </article>
          ))}
        </section>

        {status ? (
          <p className={status.error ? 'title-status title-error' : 'title-status'} role="status">
            {status.text}
          </p>
        ) : null}

        <section className="title-limits" aria-label="Known limits">
          <h2>About browser saves</h2>
          <ul>
            {props.disclosures.map((line) => (
              <li key={line}>{line}</li>
            ))}
            <li>Export a save file to keep a copy outside this browser.</li>
          </ul>
        </section>
      </div>

      <input
        ref={fileInput}
        type="file"
        accept="application/json,.json"
        className="title-file"
        aria-label="Save file to import"
        onChange={(event) => void onFile(event)}
      />

      {confirm ? (
        <ConfirmDialog
          confirm={confirm}
          tickHz={props.tickHz}
          onCancel={() => setConfirm(null)}
          onConfirm={() => {
            if (confirm.kind === 'new-game') {
              setConfirm(null);
              props.onNewGame(confirm.slot.slotId);
            } else if (confirm.kind === 'import') {
              void finishImport(confirm.slot.slotId, confirm.save, confirm.fromVersion);
            } else {
              void props.onDelete(confirm.slot.slotId).then(
                () => {
                  setStatus({ text: `${slotName(confirm.slot.slotId)} deleted.`, error: false });
                  setConfirm(null);
                  return refresh();
                },
                (error: unknown) => {
                  console.error(error);
                  setStatus({ text: 'Delete failed.', error: true });
                  setConfirm(null);
                },
              );
            }
          }}
        />
      ) : null}
    </main>
  );
}

function ConfirmDialog(props: {
  confirm: Confirm;
  tickHz: number;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  const { confirm } = props;
  const name = slotName(confirm.slot.slotId);
  const holds =
    confirm.slot.kind === 'ready'
      ? `${name} holds a ${slotCharacter(confirm.slot)}.`
      : confirm.slot.kind === 'newer'
        ? `${name} holds a save from a newer version of the game.`
        : `${name} holds an unreadable save.`;
  const title =
    confirm.kind === 'new-game'
      ? `Overwrite ${name}?`
      : confirm.kind === 'import'
        ? `Replace ${name} with the imported save?`
        : `Delete ${name}?`;
  const action =
    confirm.kind === 'new-game'
      ? 'Overwrite and start'
      : confirm.kind === 'import'
        ? 'Replace with import'
        : 'Delete save';
  const consequence =
    confirm.kind === 'new-game'
      ? 'Starting a new game here erases it. This cannot be undone. Export it first to keep a copy.'
      : confirm.kind === 'import'
        ? 'The imported character replaces it. This cannot be undone.'
        : 'Deleting erases it. This cannot be undone. Export it first to keep a copy.';
  return (
    <div className="title-confirm" role="dialog" aria-modal="true" aria-label={title}>
      <div className="title-confirm-card">
        <h2>{title}</h2>
        <p>{holds}</p>
        <p>{consequence}</p>
        <div className="title-confirm-buttons">
          <button type="button" autoFocus onClick={props.onCancel}>
            Cancel
          </button>
          <button type="button" className="slot-danger" onClick={props.onConfirm}>
            {action}
          </button>
        </div>
      </div>
    </div>
  );
}
