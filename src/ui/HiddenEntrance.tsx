import { useEffect, useState } from 'preact/hooks';
import { anyPanelOpen, subscribePanels } from './panelStore.ts';

export interface HiddenEntranceView {
  open: boolean;
  nearEntrance: boolean;
  nearClue: boolean;
  clue: string;
  /** M10 fix: below the proposed warning level. A warning only, never a lock. */
  lowLevel: boolean;
}

let current: HiddenEntranceView | null = null;
const listeners = new Set<() => void>();

export function setHiddenEntranceView(next: HiddenEntranceView | null): void {
  if (JSON.stringify(next) === JSON.stringify(current)) return;
  current = next;
  for (const listener of listeners) listener();
}

/** M10: clue and interaction prompt for the hidden dungeon entrance. */
export function HiddenEntrance(props: { onOpen: () => void }) {
  const [view, setView] = useState(current);
  const [covered, setCovered] = useState(anyPanelOpen());
  useEffect(() => {
    const listener = () => setView(current);
    listeners.add(listener);
    listener();
    const off = subscribePanels(() => setCovered(anyPanelOpen()));
    return () => {
      listeners.delete(listener);
      off();
    };
  }, []);
  if (!view || covered) return null;
  return (
    <div className="hidden-entrance" role="region" aria-label="Hidden entrance">
      {view.nearClue && !view.open ? <p>{view.clue}</p> : null}
      {view.nearEntrance && !view.open ? (
        <button
          type="button"
          onClick={(event) => {
            props.onOpen();
            event.currentTarget.blur();
          }}
        >
          E — Lay a hand on the sealed stone
        </button>
      ) : null}
      {view.nearEntrance && view.open ? (
        <p>The passage is open. Walk into the glowing threshold to enter Whispering Hollow.</p>
      ) : null}
      {view.nearEntrance && view.lowLevel ? (
        <p className="hidden-entrance-warning" role="note">
          Warning: the monsters in Whispering Hollow are much stronger than in the regular dungeon.
          You can still enter, but be ready to retreat.
        </p>
      ) : null}
      {!view.nearEntrance && view.open ? <p>The sealed stone to the north is now open.</p> : null}
    </div>
  );
}
