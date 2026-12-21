import { expect, test } from '@playwright/test';
import { debugButton, readSlot, start } from './m5.helpers.ts';
import { probe6, step6 } from './m6.helpers.ts';

test('the in-game Menu pauses the sim in the boss room, still saves, and resumes on close', async ({
  page,
}) => {
  await start(page);
  await debugButton(page, 'Boss room');
  await expect.poll(async () => (await step6(page)).zoneId).toBe('dungeon');
  await expect
    .poll(async () => (await step6(page, 0, -1, 4)).boss?.engaged ?? false, { timeout: 20_000 })
    .toBe(true);

  await page.getByRole('button', { name: 'Menu', exact: true }).click();
  const menu = page.getByRole('dialog', { name: 'Game menu' });
  await expect(menu).toBeVisible();
  const paused = await probe6(page);
  await page.waitForTimeout(4000);
  const still = await probe6(page);
  expect(still.tick).toBe(paused.tick);
  expect(still.hp).toBe(paused.hp);
  expect(still.boss).toEqual(paused.boss);
  expect(still.monsters).toEqual(paused.monsters);

  // Save now works while paused.
  const before = (await readSlot(page))?.data.savedAt;
  await menu.getByRole('button', { name: 'Save now' }).click();
  await expect(menu).toContainText('Saved.');
  await expect.poll(async () => (await readSlot(page))?.data.savedAt).not.toBe(before);
  expect((await probe6(page)).tick).toBe(paused.tick);

  // Closing resumes play from where it stopped, with no catch-up burst.
  await menu.getByRole('button', { name: 'Back to game' }).click();
  await expect(menu).toBeHidden();
  const resumedAt = Date.now();
  await expect.poll(async () => (await probe6(page)).tick).toBeGreaterThan(paused.tick);
  const first = await probe6(page);
  // At most the ticks that fit in the time since closing (plus the 8-tick cap slack).
  expect(first.tick - paused.tick).toBeLessThanOrEqual(
    Math.ceil(((Date.now() - resumedAt) / 1000) * 20) + 8,
  );
  await expect
    .poll(async () => (await probe6(page)).tick, { timeout: 20_000 })
    .toBeGreaterThanOrEqual(paused.tick + 20);
});
