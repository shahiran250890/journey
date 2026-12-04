import type { GearSlot, RarityId } from '../loot/types.ts';
import type { Vec } from '../world/types.ts';

export const QUEST_STATUSES = ['available', 'active', 'ready', 'done'] as const;

/**
 * available: offered by the giver. active: accepted, objective not met.
 * ready: objective met, waiting to be turned in. done: turned in and rewarded.
 */
export type QuestStatus = (typeof QUEST_STATUSES)[number];

export type QuestKind = 'kill' | 'collect' | 'dungeon';

export interface QuestReward {
  xp: number;
  gold: number;
  item: { slot: GearSlot; rarity: RarityId };
}

export interface QuestDef {
  id: string;
  kind: QuestKind;
  /** A monster id for kill, `herb` for collect, the boss id for dungeon. */
  target: string;
  count: number;
  title: string;
  summary: string;
  rewards: QuestReward;
}

export interface QuestEntry {
  id: string;
  status: QuestStatus;
  progress: number;
}

export interface QuestGiver {
  id: string;
  name: string;
  zoneId: string;
  x: number;
  y: number;
  talkRadius: number;
}

export interface HerbSpot {
  id: string;
  zoneId: string;
  x: number;
  y: number;
}

export interface HerbNode extends HerbSpot {
  /** Tick from which the herb can be gathered again. 0 means ready now. */
  readyAt: number;
}

export interface QuestRules {
  giver: QuestGiver;
  quests: readonly QuestDef[];
  herbs: {
    name: string;
    gatherRadius: number;
    respawnTicks: number;
    spots: readonly HerbSpot[];
  };
}

export interface WorldProgress {
  bossDefeated: boolean;
  bossKills: number;
}

export function freshWorldProgress(): WorldProgress {
  return { bossDefeated: false, bossKills: 0 };
}

export function isQuestStatus(value: string): value is QuestStatus {
  return (QUEST_STATUSES as readonly string[]).includes(value);
}

export function withinTalkRange(giver: QuestGiver, zoneId: string, player: Vec): boolean {
  if (zoneId !== giver.zoneId) return false;
  return Math.hypot(player.x - giver.x, player.y - giver.y) <= giver.talkRadius;
}
