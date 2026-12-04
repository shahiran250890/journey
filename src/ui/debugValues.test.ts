import { describe, expect, it } from 'vitest';
import { DROP_RATE_MAX, parseDropRate } from './debugValues.ts';

describe('debug drop-rate field', () => {
  it('clamps 1001 to the 1000 bound instead of throwing', () => {
    expect(parseDropRate('1001')).toEqual({
      value: DROP_RATE_MAX,
      note: 'Drop rate x1000 (clamped, allowed 0 to 1000)',
    });
    expect(parseDropRate('-3')).toMatchObject({ value: 0 });
    expect(parseDropRate(' 2.5 ')).toEqual({ value: 2.5, note: 'Drop rate x2.5' });
  });

  it('refuses text that is not a number', () => {
    expect(parseDropRate('abc')).toHaveProperty('error');
    expect(parseDropRate('')).toHaveProperty('error');
    expect(parseDropRate('Infinity')).toHaveProperty('error');
  });
});
