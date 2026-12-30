export interface QuestView {
  id: string;
  kind: 'kill' | 'collect' | 'dungeon';
  /** standard, the special class quest, or the one-time Class Change town quest. */
  category: 'standard' | 'class' | 'town' | 'mount';
  oneTime: boolean;
  requiresClassless: boolean;
  /** M9: offered from this level (absent: any level). */
  minLevel?: number;
  /** The objective's target (monster id, herb, boss id). */
  target?: string;
  title: string;
  summary: string;
  status: 'available' | 'active' | 'ready' | 'done';
  progress: number;
  count: number;
  rewards: {
    xp: number;
    gold: number;
    item: { slot: string; rarity: string } | null;
    classChange: string | null;
    classChoice: boolean;
    /** M9: the mount grade granted, if any. */
    mount?: string | null;
  };
}

export interface BossView {
  name: string;
  hp: number;
  maxHp: number;
  phase: 1 | 2;
  alive: boolean;
  engaged: boolean;
}

export interface QuestState {
  quests: QuestView[];
  giverName: string;
  nearGiver: boolean;
  gold: number;
  /** No free bag slot: a quest reward cannot be taken. */
  bagFull: boolean;
  /** The player has a class (or a class choice waiting): the special class quest cannot be turned in. */
  classed: boolean;
  /** M9: the player's level, for quests offered from a minimum level. */
  level: number;
  /** M10 fix: the mount grade the player owns, so a mount reward can say it will not replace a better one. */
  mountGrade: string | null;
  bossDefeated: boolean;
  /** Shown while the player is in the boss's zone and the fight is on. */
  boss: BossView | null;
}

const listeners = new Set<() => void>();

let state: QuestState = {
  quests: [],
  giverName: '',
  nearGiver: false,
  gold: 0,
  bagFull: false,
  classed: false,
  level: 1,
  mountGrade: null,
  bossDefeated: false,
  boss: null,
};
let signature = '';

export function getQuestState(): QuestState {
  return state;
}

export function subscribeQuests(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** Replaces the quest view and notifies only when something visible changed. */
export function setQuestState(next: QuestState): void {
  const nextSignature = JSON.stringify(next);
  if (nextSignature === signature) return;
  signature = nextSignature;
  state = next;
  for (const listener of listeners) listener();
}

/** US-15: a classless-only quest while the player has a class (or a class to pick). */
export function classlessOnly(quest: QuestView, classed: boolean): boolean {
  return classed && quest.requiresClassless && quest.status !== 'done';
}

export function questObjective(quest: QuestView, classed = false): string {
  if (classlessOnly(quest, classed)) {
    return 'Classless only: progress does not count while you have a class';
  }
  if (quest.kind === 'dungeon')
    return quest.progress >= quest.count ? 'Boss defeated' : 'Defeat the boss';
  if (quest.category === 'town') return `${quest.progress}/${quest.count} bandits driven off`;
  if (quest.category === 'mount' && quest.kind === 'kill') {
    return `${quest.progress}/${quest.count} ${quest.target ?? 'monster'}s driven off`;
  }
  const noun = quest.kind === 'collect' ? 'gathered' : 'slain';
  return `${quest.progress}/${quest.count} ${noun}`;
}

const MOUNT_RANKS: Record<string, number> = { common: 1, rare: 2, epic: 3, legendary: 4 };

/** M10 fix: the player already owns a mount better than the one this quest rewards. */
export function keepsBetterMount(quest: QuestView, owned: string | null): boolean {
  const reward = quest.rewards.mount;
  if (!reward || !owned) return false;
  return (MOUNT_RANKS[owned] ?? 0) > (MOUNT_RANKS[reward] ?? 0);
}

function gradeName(grade: string): string {
  return grade.charAt(0).toUpperCase() + grade.slice(1);
}

/** M10 fix: quest text that does not promise a mount the turn-in will not grant. */
export function questSummaryText(quest: QuestView, owned: string | null): string {
  if (!keepsBetterMount(quest, owned) || !owned) return quest.summary;
  const reward = gradeName(quest.rewards.mount ?? '');
  const have = gradeName(owned);
  if (quest.status === 'done') {
    return (
      'You already had a better mount (your ' +
      have +
      ' mount), so the ' +
      reward +
      " mount did not replace it. The quest's XP and gold were paid."
    );
  }
  return (
    'Elder Maren keeps a steady horse for a traveller who has proven themselves. You already have a better mount (your ' +
    have +
    ' mount), so the ' +
    reward +
    " mount will not replace it. Reach level 5 and drive off 5 boars to earn this quest's XP and gold."
  );
}

export function rewardText(quest: QuestView, owned: string | null = null): string {
  const parts: string[] = [];
  if (quest.rewards.xp > 0) parts.push(`${quest.rewards.xp} XP`);
  if (quest.rewards.gold > 0) parts.push(`${quest.rewards.gold} gold`);
  const item = quest.rewards.item;
  if (item) parts.push(`${title(item.rarity)} ${item.slot}`);
  if (quest.rewards.classChange) parts.push(`${title(quest.rewards.classChange)} Class Change`);
  if (quest.rewards.classChoice) parts.push('a class of your choice, Legendary or above');
  if (quest.rewards.mount) {
    const grade = quest.rewards.mount;
    const name = grade.charAt(0).toUpperCase() + grade.slice(1) + ' mount';
    parts.push(
      keepsBetterMount(quest, owned)
        ? name + ' (not granted: you already have a better mount)'
        : name,
    );
  }
  return parts.join(' · ');
}

/** A reward that needs a free bag slot (gear or the Class Change item). */
/** M9: a level-gated quest the player is not yet high enough level to accept. */
export function levelLocked(quest: QuestView, level: number): boolean {
  return quest.minLevel !== undefined && quest.status === 'available' && level < quest.minLevel;
}

export function rewardNeedsBag(quest: QuestView): boolean {
  return quest.rewards.item !== null || quest.rewards.classChange !== null;
}

function title(value: string): string {
  return value.charAt(0).toUpperCase() + value.slice(1);
}
