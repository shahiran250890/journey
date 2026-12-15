import { useEffect, useRef, useState } from 'preact/hooks';
import { getDebugState, subscribeDebug } from './debugStore.ts';
import { getLastSaved, subscribeLastSaved } from './saveStatus.ts';
import { closePanel, isPanelOpen, openPanel, subscribePanels } from './panelStore.ts';

export interface GameMenuActions {
  slotLabel: string;
  autosaveSeconds: number;
  disclosures: readonly string[];
  onSaveNow: () => Promise<void>;
  onExport: () => Promise<void>;
  /** Saves, then goes back to the title screen. */
  onQuitToTitle: () => Promise<void>;
}

/** The in-game menu: save, export, and back to the title, with the save limits stated. */
export function GameMenu(props: GameMenuActions) {
  const [open, setOpen] = useState(isPanelOpen('game-menu'));
  useEffect(() => subscribePanels(() => setOpen(isPanelOpen('game-menu'))), []);
  const [debugShown, setDebugShown] = useState(getDebugState().visible);
  useEffect(() => subscribeDebug(() => setDebugShown(getDebugState().visible)), []);
  const [lastSaved, setLastSavedView] = useState(getLastSaved());
  useEffect(() => subscribeLastSaved(() => setLastSavedView(getLastSaved())), []);
  const [status, setStatus] = useState<{ text: string; error: boolean } | null>(null);
  const [busy, setBusy] = useState(false);
  const card = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (open) card.current?.focus();
    else setStatus(null);
  }, [open]);

  const run = async (action: () => Promise<void>, done: string) => {
    setBusy(true);
    try {
      await action();
      setStatus({ text: done, error: false });
    } catch (error) {
      setStatus({
        text: error instanceof Error ? error.message : 'Something went wrong.',
        error: true,
      });
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <button
        type="button"
        className={debugShown ? 'menu-button menu-button-debug' : 'menu-button'}
        aria-expanded={open}
        onClick={(event) => {
          (event.currentTarget as HTMLButtonElement).blur();
          if (open) closePanel('game-menu');
          else openPanel('game-menu');
        }}
      >
        Menu
      </button>
      {open ? (
        <div className="game-menu" role="dialog" aria-label="Game menu">
          <div className="game-menu-card" ref={card} tabIndex={-1}>
            <p className="hud-kicker">{props.slotLabel}</p>
            <h1>Menu</h1>
            <p className="game-menu-saved">
              {lastSaved === null
                ? 'Not saved yet in this session.'
                : `Last saved ${new Date(lastSaved).toLocaleTimeString(undefined, {
                    hour: '2-digit',
                    minute: '2-digit',
                    second: '2-digit',
                  })}. Autosave runs every ${props.autosaveSeconds} seconds and on key events.`}
            </p>
            <div className="game-menu-buttons">
              <button
                type="button"
                disabled={busy}
                onClick={() => void run(props.onSaveNow, 'Saved.')}
              >
                Save now
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() => void run(props.onExport, 'Save file exported.')}
              >
                Export save file
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() => void run(props.onQuitToTitle, 'Saved. Returning to the title…')}
              >
                Save and return to title
              </button>
              <button type="button" onClick={() => closePanel('game-menu')}>
                Back to game
              </button>
            </div>
            {status ? (
              <p
                className={status.error ? 'game-menu-status title-error' : 'game-menu-status'}
                role="status"
              >
                {status.text}
              </p>
            ) : null}
            <ul className="game-menu-limits" aria-label="Known limits">
              {props.disclosures.map((line) => (
                <li key={line}>{line}</li>
              ))}
            </ul>
          </div>
        </div>
      ) : null}
    </>
  );
}
