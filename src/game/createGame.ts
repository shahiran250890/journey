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
  return new Phaser.Game({
    type: Phaser.AUTO,
    parent: options.parent,
    backgroundColor: '#3d8a48',
    banner: false,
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
