const listeners = new Set<() => void>();

let notice: string | null = null;

export function getSaveNotice(): string | null {
  return notice;
}

export function setSaveNotice(message: string | null): void {
  if (notice === message) return;
  notice = message;
  for (const listener of listeners) listener();
}

export function subscribeSaveNotice(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export const NEWER_SAVE_MESSAGE = 'This save is from a newer version of the game.';
