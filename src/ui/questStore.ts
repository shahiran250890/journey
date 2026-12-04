export interface QuestView {
  id: string;
  kind: 'kill' | 'collect' | 'dungeon';
  title: string;
  summary: string;
  status: 'available' | 'active' | 'ready' | 'done';
  progress: number;
  count: number;
  rewards: { xp: number; gold: number; item: { slot: string; rarity: string } };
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

export function questObjective(quest: QuestView): string {
  if (quest.kind === 'dungeon')
    return quest.progress >= quest.count ? 'Boss defeated' : 'Defeat the boss';
  const noun = quest.kind === 'collect' ? 'gathered' : 'slain';
  return `${quest.progress}/${quest.count} ${noun}`;
}

export function rewardText(quest: QuestView): string {
  const item = quest.rewards.item;
  const rarity = item.rarity.charAt(0).toUpperCase() + item.rarity.slice(1);
  return `${quest.rewards.xp} XP · ${quest.rewards.gold} gold · ${rarity} ${item.slot}`;
}
