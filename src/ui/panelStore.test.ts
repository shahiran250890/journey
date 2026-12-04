import { beforeEach, describe, expect, it } from 'vitest';
import {
  anyPanelOpen,
  closePanel,
  closeTopPanel,
  handleEscape,
  isPanelOpen,
  openPanel,
  openPanels,
  resetPanels,
  subscribePanels,
  togglePanel,
} from './panelStore.ts';
import { blocksGameplayInput, releaseFocus } from './typingTarget.ts';

/** What WorldScene checks every frame before it reads WASD and clicks. */
function gameplayBlocked(active: object | null): boolean {
  return blocksGameplayInput(active) || anyPanelOpen();
}

describe('panel open state blocks gameplay input', () => {
  beforeEach(() => resetPanels());

  it('blocks while a panel is open even with focus on the page body', () => {
    const body = { tagName: 'BODY' };
    expect(gameplayBlocked(body)).toBe(false);
    openPanel('inventory');
    expect(gameplayBlocked(body)).toBe(true);
    expect(gameplayBlocked(null)).toBe(true);
    closePanel('inventory');
    expect(gameplayBlocked(body)).toBe(false);
  });

  it('keeps blocking after the drop confirm is cancelled while the bag stays open', () => {
    openPanel('inventory');
    openPanel('drop-confirm');
    closePanel('drop-confirm');
    expect(isPanelOpen('inventory')).toBe(true);
    expect(gameplayBlocked({ tagName: 'BODY' })).toBe(true);
  });

  it('closes only the topmost panel on Esc, so C and I both open need two presses', () => {
    togglePanel('character');
    togglePanel('inventory');
    expect(openPanels()).toEqual(['character', 'inventory']);
    expect(handleEscape(null)).toBe('closed');
    expect(openPanels()).toEqual(['character']);
    expect(gameplayBlocked(null)).toBe(true);
    expect(handleEscape(null)).toBe('closed');
    expect(gameplayBlocked(null)).toBe(false);
    expect(handleEscape(null)).toBe('none');
  });

  it('raises a reopened panel to the top', () => {
    openPanel('inventory');
    openPanel('character');
    openPanel('inventory');
    expect(openPanels()).toEqual(['character', 'inventory']);
    expect(closeTopPanel()).toBe('inventory');
  });

  it('notifies listeners on every change', () => {
    let calls = 0;
    const stop = subscribePanels(() => {
      calls += 1;
    });
    openPanel('character');
    closePanel('character');
    closePanel('character');
    stop();
    openPanel('character');
    expect(calls).toBe(2);
  });
});

describe('releasing a stuck text field', () => {
  beforeEach(() => resetPanels());

  it('Esc blurs a focused text field before it closes any panel', () => {
    let blurred = false;
    const field = {
      tagName: 'INPUT',
      type: 'text',
      blur: () => {
        blurred = true;
      },
    };
    openPanel('character');
    expect(handleEscape(field)).toBe('blurred');
    expect(blurred).toBe(true);
    expect(isPanelOpen('character')).toBe(true);
  });

  it('a canvas click blurs the active element but never the body', () => {
    let blurred = 0;
    const body = { tagName: 'BODY', blur: () => (blurred += 100) };
    const field = { tagName: 'INPUT', blur: () => (blurred += 1) };
    expect(releaseFocus(field, body)).toBe(true);
    expect(releaseFocus(body, body)).toBe(false);
    expect(releaseFocus(null, body)).toBe(false);
    expect(blurred).toBe(1);
  });
});
