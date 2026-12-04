import { describe, expect, it } from 'vitest';
import { articleFor, withArticle } from './text.ts';

describe('withArticle', () => {
  it('picks a or an by sound for every rarity and class', () => {
    expect(withArticle('Epic Warrior')).toBe('an Epic Warrior');
    expect(withArticle('Unique Mage')).toBe('a Unique Mage');
    expect(withArticle('Legendary Archer')).toBe('a Legendary Archer');
    expect(withArticle('Common Mage')).toBe('a Common Mage');
    expect(withArticle('Rare Warrior')).toBe('a Rare Warrior');
    expect(withArticle('Mythical Archer')).toBe('a Mythical Archer');
    expect(withArticle('Archer')).toBe('an Archer');
    expect(articleFor('')).toBe('a');
  });
});
