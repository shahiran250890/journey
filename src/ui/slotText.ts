import type { SlotSummary } from '../core/save/slots.ts';

const ZONE_LABEL: Record<string, string> = {
  town: 'Town',
  overworld: 'Overworld',
  dungeon: 'Cave dungeon',
  wilds: 'The Wilds',
  'hidden-dungeon': 'Whispering Hollow',
};

function titleCase(text: string): string {
  return text
    .split(/[-_\s]+/)
    .filter(Boolean)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(' ');
}

export function slotNumber(slotId: string): string {
  return slotId.replace('slot-', '');
}

export function slotName(slotId: string): string {
  return `Slot ${slotNumber(slotId)}`;
}

/** "1h 05m", "12m", or "under a minute". */
export function formatPlayTime(playTicks: number, tickHz: number): string {
  const minutes = tickHz > 0 ? Math.floor(playTicks / tickHz / 60) : 0;
  if (minutes < 1) return 'under a minute';
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  if (hours === 0) return `${rest}m`;
  return `${hours}h ${String(rest).padStart(2, '0')}m`;
}

export function formatSavedAt(savedAt: number | null, locale?: string): string {
  if (savedAt === null) return 'Saved before save times were kept';
  const when = new Date(savedAt);
  if (Number.isNaN(when.getTime())) return 'Save time unknown';
  return `Saved ${when.toLocaleString(locale, {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  })}`;
}

/** The character line on a slot card, e.g. "Level 12 Rare Warrior". */
export function slotCharacter(summary: SlotSummary): string {
  switch (summary.kind) {
    case 'empty':
      return 'Empty';
    case 'corrupt':
      return 'Unreadable save';
    case 'newer':
      return 'Saved by a newer version';
    case 'ready': {
      const cls =
        summary.classId && summary.classRarity
          ? `${titleCase(summary.classRarity)} ${titleCase(summary.classId)}`
          : 'Classless';
      return `Level ${summary.level} ${cls}`;
    }
  }
}

/** The detail lines under the character line. */
export function slotDetails(summary: SlotSummary, tickHz: number, locale?: string): string[] {
  switch (summary.kind) {
    case 'empty':
      return ['No character yet.'];
    case 'corrupt':
      return ['A copy was kept aside. A new game here replaces it.'];
    case 'newer':
      return [
        `Save version ${summary.version}. This version cannot open it, so it is left untouched.`,
      ];
    case 'ready':
      return [
        `${ZONE_LABEL[summary.zoneId] ?? titleCase(summary.zoneId)} · ${summary.gold} gold · Played ${formatPlayTime(summary.playTicks, tickHz)}`,
        formatSavedAt(summary.savedAt, locale),
      ];
  }
}
