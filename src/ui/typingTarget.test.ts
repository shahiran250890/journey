import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { blocksGameplayInput, isTextEntryTarget } from './typingTarget.ts';

describe('text entry focus', () => {
  it('counts text fields, textareas, and contenteditable only', () => {
    expect(isTextEntryTarget(null)).toBe(false);
    expect(isTextEntryTarget({ tagName: 'INPUT', type: 'text' })).toBe(true);
    expect(isTextEntryTarget({ tagName: 'INPUT' })).toBe(true);
    expect(isTextEntryTarget({ tagName: 'INPUT', type: 'number' })).toBe(true);
    expect(isTextEntryTarget({ tagName: 'INPUT', type: 'search' })).toBe(true);
    expect(isTextEntryTarget({ tagName: 'TEXTAREA' })).toBe(true);
    expect(isTextEntryTarget({ tagName: 'DIV', isContentEditable: true })).toBe(true);
    expect(isTextEntryTarget({ tagName: 'INPUT', type: 'checkbox' })).toBe(false);
    expect(isTextEntryTarget({ tagName: 'INPUT', type: 'radio' })).toBe(false);
    expect(isTextEntryTarget({ tagName: 'INPUT', type: 'range' })).toBe(false);
    expect(isTextEntryTarget({ tagName: 'INPUT', type: 'button' })).toBe(false);
    expect(isTextEntryTarget({ tagName: 'SELECT' })).toBe(false);
    expect(isTextEntryTarget({ tagName: 'BODY' })).toBe(false);
  });

  it('treats the character sheet as a gameplay block along with text fields', () => {
    expect(blocksGameplayInput(null)).toBe(false);
    expect(blocksGameplayInput({ tagName: 'INPUT', type: 'text' })).toBe(true);
    expect(blocksGameplayInput({ tagName: 'BUTTON', closest: () => null })).toBe(false);
    expect(
      blocksGameplayInput({
        tagName: 'BUTTON',
        closest: (selector: string) => (selector === '[data-blocks-gameplay]' ? {} : null),
      }),
    ).toBe(true);
  });

  it('is what the scene and the debug panel use for keyboard focus', () => {
    const scene = readFileSync('src/game/WorldScene.ts', 'utf8');
    const panel = readFileSync('src/ui/DebugPanel.tsx', 'utf8');
    expect(scene).toContain('blocksGameplayInput');
    expect(scene).toContain("addEventListener('focusin'");
    expect(scene).toContain("addEventListener('focusout'");
    expect(scene).toContain('syncKeyCapture');
    expect(scene).not.toContain('instanceof HTMLInputElement');
    expect(panel).toContain('isTextEntryTarget');
    expect(panel).toContain('blur()');
  });
});
