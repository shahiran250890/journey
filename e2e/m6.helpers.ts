import { expect, type Page } from '@playwright/test';
import { debugButton, probe, step, type M5Probe } from './m5.helpers.ts';

export interface MonsterProbe {
  id: string;
  kind: string;
  x: number;
  y: number;
  hp: number;
  maxHp: number;
  stunned: boolean;
  slowed: boolean;
}

export interface M6Probe extends M5Probe {
  level: number;
  characterClass: { id: string; rarity: string } | null;
  classOffer: string[];
  classChoicePending: boolean;
  lastSkill: { skillId: string; tick: number } | null;
  skills: { id: string; unlocked: boolean; cooldownLeft: number }[];
  skillEffects: number;
  skillShots: number;
  monsters: MonsterProbe[];
  mana: number;
  maxMana: number;
  skillRefused: { skillId: string; tick: number; need: number } | null;
  skillReadyAt: Record<string, number>;
}

export const CLASS_QUEST = {
  calling: 'special-class-quest',
  unbinding: 'class-change-town-quest',
} as const;

export async function probe6(page: Page): Promise<M6Probe> {
  return (await probe(page)) as M6Probe;
}

export async function step6(page: Page, x = 0, y = 0, steps = 2): Promise<M6Probe> {
  return (await step(page, x, y, steps)) as M6Probe;
}

export async function setClass(page: Page, classId: string, rarity: string): Promise<void> {
  const panel = page.getByRole('region', { name: 'Developer debug panel' });
  await panel.locator('select[aria-label="Debug class"]').selectOption(classId);
  await panel.locator('select[aria-label="Debug class rarity"]').selectOption(rarity);
  await debugButton(page, 'Set class');
  await expect
    .poll(async () => (await step6(page)).characterClass)
    .toEqual({ id: classId, rarity });
}

/** Page coordinates of a world point (published with ?debug=1). */
export async function screenOf(
  page: Page,
  x: number,
  y: number,
): Promise<{ x: number; y: number }> {
  return page.evaluate(
    ({ x, y }) => {
      const fn = (
        window as unknown as {
          __journeyScreen?: (x: number, y: number) => { x: number; y: number };
        }
      ).__journeyScreen;
      if (typeof fn !== 'function') throw new Error('__journeyScreen is not published');
      return fn(x, y);
    },
    { x, y },
  );
}

/** Points the mouse at a world point, so skills aim there. */
export async function aimAt(page: Page, x: number, y: number): Promise<void> {
  const point = await screenOf(page, x, y);
  await page.mouse.move(point.x, point.y);
}

/**
 * Holds a skill key until the sim records the cast (real frames read keys),
 * then releases it.
 */
export async function castWithKey(page: Page, key: string, skillId: string): Promise<M6Probe> {
  const before = (await probe6(page)).lastSkill?.tick ?? -1;
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  await page.keyboard.down(key);
  try {
    await expect
      .poll(
        async () => {
          const now = await probe6(page);
          return now.lastSkill && now.lastSkill.tick > before ? now.lastSkill.skillId : '';
        },
        { timeout: 10_000 },
      )
      .toBe(skillId);
  } finally {
    await page.keyboard.up(key);
  }
  return probe6(page);
}

export function bossOf(state: M6Probe): MonsterProbe | undefined {
  const boss = state.boss;
  if (!boss) return undefined;
  return state.monsters.find(
    (monster) => Math.abs(monster.x - boss.x) < 1e-6 && Math.abs(monster.y - boss.y) < 1e-6,
  );
}

/**
 * Holds the sim between frames (debug/probe mode) so only `__journeyAdvance`
 * steps it, or lets frames run it again. Since the sim keeps real time on a
 * slow page, a short effect (a 30-tick stun, mana spent before it regens) can
 * be over by the time a loaded runner gets from the cast to the assertion.
 */
export async function holdSim(page: Page, hold: boolean): Promise<void> {
  await page.evaluate((value) => {
    const set = (window as unknown as { __journeyHoldSim?: (hold: boolean) => void })
      .__journeyHoldSim;
    if (typeof set !== 'function') throw new Error('__journeyHoldSim is not published');
    set(value);
  }, hold);
}

/**
 * Like castWithKey, but the sim must be held (holdSim): steps it one tick at
 * a time until the cast is recorded, and returns that tick's state, so a
 * short effect of the cast is still there when the caller checks it.
 */
export async function castWithKeyHeld(page: Page, key: string, skillId: string): Promise<M6Probe> {
  const before = (await probe6(page)).lastSkill?.tick ?? -1;
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  await page.keyboard.down(key);
  let now = await probe6(page);
  try {
    await expect
      .poll(
        async () => {
          now = await step6(page, 0, 0, 1);
          return now.lastSkill && now.lastSkill.tick > before ? now.lastSkill.skillId : '';
        },
        { timeout: 10_000 },
      )
      .toBe(skillId);
  } finally {
    await page.keyboard.up(key);
  }
  return now;
}
