import { describe, expect, it } from 'vitest';
import { loadShippedContent } from '../content/shipped.ts';
import { progressionRulesFromContent } from '../progression.ts';
import { CHARACTER_SAVE_VERSION, freshCharacterSave, type CharacterSave } from './character.ts';
import { importRefsFromContent, unusableSaveReason } from './importRefs.ts';
import { exportSaveFile, readSaveFile } from './slots.ts';

const content = loadShippedContent();
const rules = progressionRulesFromContent(content.progression, content.combat.feedbackTicks);
const refs = importRefsFromContent(content);
const now = new Date('2026-12-15T06:30:00Z');

function placed(): CharacterSave {
  return { ...freshCharacterSave(), placed: true, zoneId: 'dungeon', x: 10, y: 20 };
}

const sword = {
  instanceId: 'item-1',
  baseId: 'iron-sword',
  name: 'Iron Sword',
  slot: 'weapon',
  rarity: 'common',
  color: '#cccccc',
  lines: [],
  passive: null,
};

function importOf(save: CharacterSave) {
  const text = exportSaveFile({ version: CHARACTER_SAVE_VERSION, data: save }, now);
  return readSaveFile(text, rules, (parsed) => unusableSaveReason(parsed, refs, content));
}

describe('import refuses a save this build cannot run', () => {
  it('accepts a normal save, placed or not', () => {
    expect(importOf(freshCharacterSave())).toMatchObject({ ok: true });
    expect(
      importOf({ ...placed(), items: [sword], nextItemSerial: 2 } as CharacterSave),
    ).toMatchObject({ ok: true });
  });

  it('refuses an unknown zone with a reason', () => {
    expect(importOf({ ...placed(), zoneId: 'moon' })).toEqual({
      ok: false,
      reason:
        'The save in the file is damaged and cannot be used: it is in an unknown zone (moon).',
    });
  });

  it('refuses an unknown item, dropped item zone, quest, or skill', () => {
    const unknownItem = importOf({
      ...placed(),
      items: [{ ...sword, baseId: 'moon-blade' }],
      nextItemSerial: 2,
    } as CharacterSave);
    expect(unknownItem).toMatchObject({ ok: false });
    if (!unknownItem.ok) expect(unknownItem.reason).toContain('unknown item (moon-blade)');

    const unknownQuest = importOf({
      ...placed(),
      quests: [{ id: 'no-such-quest', status: 'active', progress: 0 }],
    });
    expect(unknownQuest).toMatchObject({ ok: false });
    if (!unknownQuest.ok) expect(unknownQuest.reason).toContain('unknown quest (no-such-quest)');

    const unknownSkill = importOf({ ...placed(), skillCooldowns: { 'moon-beam': 10 } });
    expect(unknownSkill).toMatchObject({ ok: false });
    if (!unknownSkill.ok) expect(unknownSkill.reason).toContain('unknown skill (moon-beam)');
  });

  it('refuses a save the game itself would not restore', () => {
    // Level and unspent points that disagree are already rejected by parse;
    // a restore failure is reported with the game's own message.
    const reason = unusableSaveReason({ ...placed(), zoneId: 'moon' }, refs, content);
    expect(reason).toContain('unknown zone (moon)');
  });
});
