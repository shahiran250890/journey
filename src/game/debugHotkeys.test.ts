import { describe, expect, it } from 'vitest';
import { commandsForHotkeys, type HotkeyEdges } from './debugHotkeys.ts';

const none: HotkeyEdges = { god: false, kill: false, spawn: false, respawn: false };

describe('debug hotkeys', () => {
  it('ignores F7, F8, F9, and R while the player is alive and debug is closed', () => {
    expect(
      commandsForHotkeys({
        debugEnabled: false,
        alive: true,
        godMode: false,
        edges: { god: true, kill: true, spawn: true, respawn: true },
      }),
    ).toEqual([]);
  });

  it('runs F7, F8, F9, and a live respawn only while debug is open', () => {
    expect(
      commandsForHotkeys({
        debugEnabled: true,
        alive: true,
        godMode: false,
        edges: { god: true, kill: true, spawn: true, respawn: true },
      }),
    ).toEqual(['respawn', 'god-on', 'kill-all', 'spawn-each']);
    expect(
      commandsForHotkeys({
        debugEnabled: true,
        alive: true,
        godMode: true,
        edges: { ...none, god: true },
      }),
    ).toEqual(['god-off']);
  });

  it('lets a dead player press R to respawn when debug is closed', () => {
    expect(
      commandsForHotkeys({
        debugEnabled: false,
        alive: false,
        godMode: false,
        edges: { ...none, respawn: true, god: true, kill: true, spawn: true },
      }),
    ).toEqual(['respawn']);
  });

  it('does not respawn twice when debug is open on the death screen', () => {
    expect(
      commandsForHotkeys({
        debugEnabled: true,
        alive: false,
        godMode: false,
        edges: { ...none, respawn: true, kill: true },
      }),
    ).toEqual(['respawn', 'kill-all']);
  });

  it('leaves R to skill 3 for a living classed player, even with debug open', () => {
    expect(
      commandsForHotkeys({
        debugEnabled: true,
        alive: true,
        godMode: false,
        skillOnR: true,
        edges: { ...none, respawn: true },
      }),
    ).toEqual([]);
    expect(
      commandsForHotkeys({
        debugEnabled: true,
        alive: false,
        godMode: false,
        skillOnR: true,
        edges: { ...none, respawn: true },
      }),
    ).toEqual(['respawn']);
  });
});
