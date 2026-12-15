import { isTextEntryTarget } from './typingTarget.ts';

/** Overlay panels that pause gameplay input while they are on screen. */
export type PanelId =
  | 'character'
  | 'inventory'
  | 'drop-confirm'
  | 'quest-log'
  | 'quest-giver'
  | 'class-choice'
  | 'use-confirm'
  | 'game-menu';

const listeners = new Set<() => void>();
/** Open panels, oldest first. The last entry is the topmost panel. */
let stack: PanelId[] = [];

export function openPanels(): readonly PanelId[] {
  return stack;
}

export function isPanelOpen(id: PanelId): boolean {
  return stack.includes(id);
}

/** Gameplay input is blocked while any panel is open, wherever focus is. */
export function anyPanelOpen(): boolean {
  return stack.length > 0;
}

export function subscribePanels(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** Opens a panel, or raises it to the top if it is already open. */
export function openPanel(id: PanelId): void {
  set([...stack.filter((entry) => entry !== id), id]);
}

export function closePanel(id: PanelId): void {
  if (!stack.includes(id)) return;
  set(stack.filter((entry) => entry !== id));
}

export function togglePanel(id: PanelId): void {
  if (isPanelOpen(id)) closePanel(id);
  else openPanel(id);
}

/** Closes the topmost panel. Returns it, or null when nothing was open. */
export function closeTopPanel(): PanelId | null {
  const top = stack[stack.length - 1];
  if (!top) return null;
  set(stack.slice(0, -1));
  return top;
}

/** Test hook: forget every open panel without notifying listeners. */
export function resetPanels(): void {
  stack = [];
}

function set(next: PanelId[]): void {
  stack = next;
  for (const listener of listeners) listener();
}

export interface FocusLike {
  blur?: () => void;
}

/**
 * Esc first releases a focused text field (so WASD works again), and
 * otherwise closes the topmost panel. Returns what it did.
 */
export function handleEscape(active: (object & FocusLike) | null): 'blurred' | 'closed' | 'none' {
  if (active !== null && isTextEntryTarget(active) && typeof active.blur === 'function') {
    active.blur();
    return 'blurred';
  }
  return closeTopPanel() === null ? 'none' : 'closed';
}
