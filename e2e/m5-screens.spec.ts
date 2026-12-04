import { expect, test, type Page } from '@playwright/test';
import path from 'node:path';
import { QUEST, accept, debugButton, probe, start, step, talk } from './m5.helpers.ts';

// Review screenshots for the Milestone 5 PR. Off by default: M5_SHOTS=1 turns it on.
const outDir = process.env.M5_SHOTS_DIR ?? '/workspace/mmorpg';
test.skip(!process.env.M5_SHOTS, 'set M5_SHOTS=1 to capture review screenshots');

async function hideDebug(page: Page): Promise<void> {
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  await page.keyboard.press('Backquote');
  await expect(page.getByRole('region', { name: 'Developer debug panel' })).toBeHidden();
}

async function showDebug(page: Page): Promise<void> {
  await page.keyboard.press('Backquote');
  await expect(page.getByRole('region', { name: 'Developer debug panel' })).toBeVisible();
}

test('captures the quest log, a boss telegraph, and boss loot', async ({ page }) => {
  await start(page);
  await talk(page);
  await accept(page, 'Thin the Pack', QUEST.wolves);
  await accept(page, 'The Warden Below', QUEST.boss);
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: 'Complete Thin the Pack' }).click();
  await expect
    .poll(async () => (await step(page)).quests.find((q) => q.id === QUEST.wolves)?.status)
    .toBe('ready');
  await hideDebug(page);
  await page.keyboard.press('KeyL');
  await expect(page.getByRole('dialog', { name: 'Quest log' })).toBeVisible();
  await page.screenshot({ path: path.join(outDir, 'm5-quest-log.png') });
  await page.keyboard.press('KeyL');

  await showDebug(page);
  await page.getByRole('checkbox', { name: 'God mode' }).click();
  await debugButton(page, 'Boss room');
  await expect.poll(async () => (await step(page)).zoneId).toBe('dungeon');
  await expect
    .poll(async () => (await step(page, 0, -1, 4)).boss?.engaged ?? false, { timeout: 20_000 })
    .toBe(true);
  await page.getByRole('textbox', { name: 'Boss HP' }).fill('320');
  await debugButton(page, 'Set boss HP');
  await hideDebug(page);
  // Let the real loop run until a telegraph is half charged, then capture it.
  await expect
    .poll(
      async () => {
        const now = await probe(page);
        const mark = now.telegraphs[0];
        return mark ? mark.landTick - now.tick : 99;
      },
      { timeout: 20_000, intervals: [50] },
    )
    .toBeLessThan(10);
  await page.screenshot({ path: path.join(outDir, 'm5-boss-telegraph.png') });

  await showDebug(page);
  await debugButton(page, 'Kill boss');
  await expect.poll(async () => (await step(page)).boss?.alive).toBe(false);
  await hideDebug(page);
  await expect.poll(async () => (await probe(page)).ground.length).toBe(2);
  await page.waitForFunction(() => new Promise((resolve) => requestAnimationFrame(resolve)));
  await page.screenshot({ path: path.join(outDir, 'm5-boss-loot.png') });
});
