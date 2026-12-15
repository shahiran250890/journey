/** When the running character was last written to its slot (wall-clock ms), for the menu. */
let lastSaved: number | null = null;
const listeners = new Set<() => void>();

export function getLastSaved(): number | null {
  return lastSaved;
}

export function setLastSaved(savedAt: number | null): void {
  lastSaved = savedAt;
  for (const listener of listeners) listener();
}

export function subscribeLastSaved(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}
