import Phaser from 'phaser';
import type { Simulation } from '../core/simulation.ts';
import { WorldScene } from './WorldScene.ts';

export function createGame(options: {
  parent: HTMLElement;
  simulation: Simulation;
  tickHz: number;
  monsterIds: readonly string[];
  playerRadius: number;
  afterTick?: () => void;
}): Phaser.Game {
  // Debug/e2e loads ?debug=1. Use setTimeout instead of rAF so a backgrounded
  // or occluded tab cannot freeze the 20 Hz sim mid-walk (that is what CI
  // saw when y stopped at 19.1 in a clear corridor).
  const debugClock =
    typeof window !== 'undefined' && new URLSearchParams(window.location.search).has('debug');
  return new Phaser.Game({
    type: Phaser.AUTO,
    parent: options.parent,
    backgroundColor: '#3d8a48',
    banner: false,
    fps: debugClock ? { forceSetTimeOut: true } : undefined,
    scale: {
      mode: Phaser.Scale.RESIZE,
      width: options.parent.clientWidth,
      height: options.parent.clientHeight,
    },
    input: { keyboard: true },
    scene: [WorldScene],
    callbacks: {
      preBoot: (game) => {
        game.registry.set('simulation', options.simulation);
        game.registry.set('tickHz', options.tickHz);
        game.registry.set('monsterIds', options.monsterIds);
        game.registry.set('playerRadius', options.playerRadius);
        game.registry.set('afterTick', options.afterTick ?? null);
      },
    },
  });
}
