import { describe, expect, it } from 'vitest';
import { freshCharacterSave } from '../../core/save/character.ts';
import { autosaveTrigger, fingerprint } from './autosave.ts';

describe('autosave triggers', () => {
  it('saves on level-up, zone change, and allocation, and ignores the first snapshot', () => {
    const base = fingerprint(freshCharacterSave());
    expect(autosaveTrigger(null, base)).toBeNull();
    expect(autosaveTrigger(base, base)).toBeNull();
    expect(autosaveTrigger(base, { ...base, level: 2 })).toBe('level-up');
    expect(autosaveTrigger(base, { ...base, zoneId: 'overworld' })).toBe('zone');
    expect(autosaveTrigger(base, { ...base, unspent: 5 })).toBe('allocate');
    expect(autosaveTrigger(base, { ...base, allocated: '1,0,0,0,0,0' })).toBe('allocate');
    expect(autosaveTrigger(base, { ...base, level: 2, unspent: 5 })).toBe('level-up');
  });
});
