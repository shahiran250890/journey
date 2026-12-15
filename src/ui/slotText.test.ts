import { describe, expect, it } from 'vitest';
import { formatPlayTime, formatSavedAt, slotCharacter, slotDetails, slotName } from './slotText.ts';

describe('slot card text', () => {
  it('formats time played from ticks', () => {
    expect(formatPlayTime(0, 20)).toBe('under a minute');
    expect(formatPlayTime(20 * 60 * 12, 20)).toBe('12m');
    expect(formatPlayTime(20 * 60 * 65, 20)).toBe('1h 05m');
  });

  it('describes each kind of slot', () => {
    expect(slotName('slot-3')).toBe('Slot 3');
    expect(slotCharacter({ slotId: 'slot-1', kind: 'empty' })).toBe('Empty');
    expect(slotCharacter({ slotId: 'slot-1', kind: 'corrupt' })).toBe('Unreadable save');
    expect(slotDetails({ slotId: 'slot-2', kind: 'newer', version: 12 }, 20)[0]).toContain(
      'Save version 12',
    );
    const ready = {
      slotId: 'slot-1',
      kind: 'ready',
      level: 14,
      classId: 'warrior',
      classRarity: 'epic',
      zoneId: 'dungeon',
      gold: 30,
      savedAt: null,
      playTicks: 20 * 60 * 95,
    } as const;
    expect(slotCharacter(ready)).toBe('Level 14 Epic Warrior');
    expect(slotCharacter({ ...ready, classId: null, classRarity: null })).toBe(
      'Level 14 Classless',
    );
    expect(slotDetails(ready, 20)).toEqual([
      'Cave dungeon · 30 gold · Played 1h 35m',
      'Saved before save times were kept',
    ]);
    expect(formatSavedAt(Date.UTC(2026, 11, 15, 6, 30), 'en-GB')).toMatch(/^Saved 15 Dec 2026/);
  });
});
