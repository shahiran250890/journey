import type { MonsterAi } from './types.ts';

export interface AiInput {
  ai: MonsterAi;
  distanceToPlayer: number;
  distanceToHome: number;
  aggroRadius: number;
  leashRadius: number;
  attackRange: number;
  homeArrive: number;
  playerAlive: boolean;
}

/**
 * Idle until the player is inside aggro, chase until in attack range,
 * and walk home once farther than the leash. A return ignores aggro
 * until the monster is home. A dead player is not a target.
 */
export function nextMonsterAi(input: AiInput): MonsterAi {
  const home = input.distanceToHome <= input.homeArrive;
  if (!input.playerAlive) {
    if (input.ai === 'idle' || home) return 'idle';
    return 'return';
  }
  if (input.ai === 'return') return home ? 'idle' : 'return';
  if (input.ai === 'idle') {
    if (input.distanceToPlayer > input.aggroRadius) return 'idle';
    if (input.distanceToHome > input.leashRadius) return 'return';
    if (input.distanceToPlayer <= input.attackRange) return 'attack';
    return 'chase';
  }
  if (input.distanceToHome > input.leashRadius) return 'return';
  if (input.distanceToPlayer <= input.attackRange) return 'attack';
  return 'chase';
}
