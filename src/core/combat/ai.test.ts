import { describe, expect, it } from 'vitest';
import { nextMonsterAi, type AiInput } from './ai.ts';

const base: AiInput = {
  ai: 'idle',
  distanceToPlayer: 10,
  distanceToHome: 0,
  aggroRadius: 4,
  leashRadius: 8,
  attackRange: 1,
  homeArrive: 0.4,
  playerAlive: true,
};

describe('monster AI', () => {
  it('idles outside aggro and chases inside it', () => {
    expect(nextMonsterAi({ ...base, distanceToPlayer: 4.1 })).toBe('idle');
    expect(nextMonsterAi({ ...base, distanceToPlayer: 4 })).toBe('chase');
  });

  it('attacks from idle or chase when the player is in reach', () => {
    expect(nextMonsterAi({ ...base, ai: 'idle', distanceToPlayer: 1 })).toBe('attack');
    expect(nextMonsterAi({ ...base, ai: 'chase', distanceToPlayer: 1, distanceToHome: 2 })).toBe(
      'attack',
    );
    expect(nextMonsterAi({ ...base, ai: 'attack', distanceToPlayer: 1.2, distanceToHome: 2 })).toBe(
      'chase',
    );
  });

  it('returns past the leash and ignores the player until it is home', () => {
    expect(nextMonsterAi({ ...base, ai: 'chase', distanceToHome: 8.1, distanceToPlayer: 2 })).toBe(
      'return',
    );
    expect(nextMonsterAi({ ...base, ai: 'attack', distanceToHome: 9, distanceToPlayer: 0.5 })).toBe(
      'return',
    );
    expect(nextMonsterAi({ ...base, ai: 'return', distanceToHome: 2, distanceToPlayer: 0.2 })).toBe(
      'return',
    );
    expect(
      nextMonsterAi({ ...base, ai: 'return', distanceToHome: 0.4, distanceToPlayer: 0.2 }),
    ).toBe('idle');
  });

  it('drops combat when the player is dead', () => {
    expect(
      nextMonsterAi({
        ...base,
        ai: 'attack',
        playerAlive: false,
        distanceToHome: 2,
        distanceToPlayer: 0.5,
      }),
    ).toBe('return');
    expect(nextMonsterAi({ ...base, ai: 'chase', playerAlive: false, distanceToHome: 0.2 })).toBe(
      'idle',
    );
    expect(nextMonsterAi({ ...base, ai: 'idle', playerAlive: false, distanceToPlayer: 0.2 })).toBe(
      'idle',
    );
  });
});
