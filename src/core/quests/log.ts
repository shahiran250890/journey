import type { QuestDef, QuestEntry, QuestReward } from './types.ts';

/**
 * Pure quest-log transitions. Every function returns a new log and never
 * mutates its input, so the simulation can diff before and after.
 */

export function freshQuestLog(defs: readonly QuestDef[]): QuestEntry[] {
  return defs.map((def) => ({ id: def.id, status: 'available', progress: 0 }));
}

/**
 * Lines a saved log up with the shipped quests. Unknown ids are dropped,
 * missing quests start available, and progress is clamped into 0..count.
 * An active quest whose progress already meets the count is ready.
 * `changed` is true when anything had to be repaired.
 */
export function normalizeQuestLog(
  defs: readonly QuestDef[],
  saved: readonly QuestEntry[],
): { log: QuestEntry[]; changed: boolean } {
  let changed = saved.length !== defs.length;
  const log = defs.map((def) => {
    const entry = saved.find((candidate) => candidate.id === def.id);
    if (!entry) {
      changed = true;
      return { id: def.id, status: 'available' as const, progress: 0 };
    }
    let progress = Number.isFinite(entry.progress) ? Math.floor(entry.progress) : 0;
    progress = Math.min(def.count, Math.max(0, progress));
    let status = entry.status;
    if (status === 'available') progress = 0;
    if (status === 'done' || status === 'ready') progress = def.count;
    if (status === 'active' && progress >= def.count) status = 'ready';
    if (status !== entry.status || progress !== entry.progress) changed = true;
    return { id: def.id, status, progress };
  });
  return { log, changed };
}

function update(
  log: readonly QuestEntry[],
  id: string,
  change: (entry: QuestEntry) => QuestEntry | null,
): QuestEntry[] | null {
  const index = log.findIndex((entry) => entry.id === id);
  const entry = log[index];
  if (!entry) return null;
  const next = change({ ...entry });
  if (!next) return null;
  const copy = log.map((item) => ({ ...item }));
  copy[index] = next;
  return copy;
}

/** available → active. Returns null when the quest cannot be accepted. */
export function acceptQuest(log: readonly QuestEntry[], id: string): QuestEntry[] | null {
  return update(log, id, (entry) =>
    entry.status === 'available' ? { ...entry, status: 'active', progress: 0 } : null,
  );
}

/**
 * active → available, progress lost. A ready quest cannot be abandoned:
 * its objective is met and only the turn-in is left.
 */
export function abandonQuest(log: readonly QuestEntry[], id: string): QuestEntry[] | null {
  return update(log, id, (entry) =>
    entry.status === 'active' ? { ...entry, status: 'available', progress: 0 } : null,
  );
}

/**
 * Counts `amount` toward every active quest of this kind and target. A quest
 * that reaches its count becomes ready. Returns the ids that changed.
 */
export function recordProgress(
  log: readonly QuestEntry[],
  defs: readonly QuestDef[],
  kind: QuestDef['kind'],
  target: string,
  amount = 1,
  classed = false,
): { log: QuestEntry[]; advanced: QuestEntry[] } {
  const advanced: QuestEntry[] = [];
  const next = log.map((entry) => {
    if (entry.status !== 'active' || amount <= 0) return { ...entry };
    const def = defs.find((candidate) => candidate.id === entry.id);
    if (!def || def.kind !== kind || def.target !== target) return { ...entry };
    // US-15: a classless-only quest makes no progress while the player has a class.
    if (classed && def.requiresClassless) return { ...entry };
    const progress = Math.min(def.count, entry.progress + amount);
    const status = progress >= def.count ? ('ready' as const) : ('active' as const);
    const changed = { id: entry.id, status, progress };
    advanced.push(changed);
    return changed;
  });
  return { log: next, advanced };
}

/** True while some active quest still wants this kind and target. */
export function wantsProgress(
  log: readonly QuestEntry[],
  defs: readonly QuestDef[],
  kind: QuestDef['kind'],
  target: string,
): boolean {
  return log.some((entry) => {
    if (entry.status !== 'active') return false;
    const def = defs.find((candidate) => candidate.id === entry.id);
    return def !== undefined && def.kind === kind && def.target === target;
  });
}

/** ready → done. Returns the rewards to grant, or null when not ready. */
export function turnInQuest(
  log: readonly QuestEntry[],
  defs: readonly QuestDef[],
  id: string,
): { log: QuestEntry[]; rewards: QuestReward } | null {
  const def = defs.find((candidate) => candidate.id === id);
  if (!def) return null;
  const next = update(log, id, (entry) =>
    entry.status === 'ready' ? { ...entry, status: 'done', progress: def.count } : null,
  );
  if (!next) return null;
  return { log: next, rewards: def.rewards };
}

/** Debug: meets the objective (accepting first if needed). A done quest stays done. */
export function completeQuestObjective(
  log: readonly QuestEntry[],
  defs: readonly QuestDef[],
  id: string,
  classed = false,
): QuestEntry[] | null {
  const def = defs.find((candidate) => candidate.id === id);
  if (!def || (classed && def.requiresClassless)) return null;
  return update(log, id, (entry) =>
    entry.status === 'done' ? null : { ...entry, status: 'ready', progress: def.count },
  );
}

/**
 * Debug "Reset quests": standard quests start over. The class quests keep
 * their state (the town quest is one-time; it has its own debug reset).
 */
export function resetStandardQuests(
  log: readonly QuestEntry[],
  defs: readonly QuestDef[],
): QuestEntry[] {
  return log.map((entry) => {
    const def = defs.find((candidate) => candidate.id === entry.id);
    if (def && def.category !== 'standard') return { ...entry };
    return { id: entry.id, status: 'available' as const, progress: 0 };
  });
}

/** Debug: both class quests back to available, the one-time rule included. */
export function resetClassQuests(
  log: readonly QuestEntry[],
  defs: readonly QuestDef[],
): QuestEntry[] {
  return log.map((entry) => {
    const def = defs.find((candidate) => candidate.id === entry.id);
    if (!def || def.category === 'standard') return { ...entry };
    return { id: entry.id, status: 'available' as const, progress: 0 };
  });
}

/**
 * After a Class Change: a done special class quest is offered again so a
 * classless player can earn a Legendary-or-above class. One-time quests stay done.
 */
export function reopenClassQuest(
  log: readonly QuestEntry[],
  defs: readonly QuestDef[],
): QuestEntry[] {
  return log.map((entry) => {
    const def = defs.find((candidate) => candidate.id === entry.id);
    if (def?.category !== 'class' || def.oneTime || entry.status !== 'done') return { ...entry };
    return { id: entry.id, status: 'available' as const, progress: 0 };
  });
}
