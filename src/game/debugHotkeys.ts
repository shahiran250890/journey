export interface HotkeyEdges {
  god: boolean;
  kill: boolean;
  spawn: boolean;
  respawn: boolean;
}

export type DebugHotkeyCommand = 'god-on' | 'god-off' | 'kill-all' | 'spawn-each' | 'respawn';

/**
 * F7, F8, F9, and a debug respawn on R only run while the debug panel is open
 * (or the page was loaded with ?debug=1, which opens it). R still respawns a
 * dead player when the panel is closed. A living player with a class uses R
 * for their third skill, so the debug respawn on R is classless only.
 */
export function commandsForHotkeys(input: {
  debugEnabled: boolean;
  alive: boolean;
  godMode: boolean;
  edges: HotkeyEdges;
  /** The player has a class: R is skill 3 while alive. */
  skillOnR?: boolean;
}): DebugHotkeyCommand[] {
  const commands: DebugHotkeyCommand[] = [];
  if (!input.alive && input.edges.respawn) commands.push('respawn');
  if (!input.debugEnabled) return commands;
  if (input.alive && input.edges.respawn && !input.skillOnR) commands.push('respawn');
  if (input.edges.god) commands.push(input.godMode ? 'god-off' : 'god-on');
  if (input.edges.kill) commands.push('kill-all');
  if (input.edges.spawn) commands.push('spawn-each');
  return commands;
}
