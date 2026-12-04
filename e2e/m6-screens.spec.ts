import { expect, test, type Page } from '@playwright/test';
import path from 'node:path';
import { debugButton, start, talk } from './m5.helpers.ts';
import { CLASS_QUEST, aimAt, castWithKey, probe6, setClass, step6 } from './m6.helpers.ts';

// Review screenshots for the Milestone 6 PR. playwright.config.ts ignores this
// file unless M6_SHOTS=1, so it never shows up as a skipped test.
const outDir = process.env.M6_SHOTS_DIR ?? '/workspace/mmorpg';

async function hideDebug(page: Page): Promise<void> {
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  await page.keyboard.press('Backquote');
  await expect(page.getByRole('region', { name: 'Developer debug panel' })).toBeHidden();
}

/** In the Warden's Hall entrance, the boss still asleep, so the player and the skill are in view. */
async function hall(page: Page, classId: string): Promise<void> {
  await start(page);
  await page.getByRole('checkbox', { name: 'God mode' }).click();
  await debugButton(page, 'Boss room');
  await expect.poll(async () => (await step6(page)).zoneId).toBe('dungeon');
  await setClass(page, classId, 'legendary');
  await hideDebug(page);
  await page.waitForTimeout(300);
}

/** Aims a few tiles north (up-right on screen) and casts. */
async function cast(page: Page, key: string, skillId: string, reach = 3.5): Promise<void> {
  const now = await probe6(page);
  await aimAt(page, now.x + reach * 0.4, now.y - reach);
  await castWithKey(page, key, skillId);
}

test('captures the class quests and the class choice', async ({ page }) => {
  await start(page);
  await talk(page);
  const giver = page.getByRole('dialog', { name: 'Elder Maren' });
  await giver
    .getByRole('listitem', { name: 'The Calling' })
    .getByRole('button', { name: 'Accept' })
    .click();
  await expect
    .poll(async () => (await step6(page)).quests.find((q) => q.id === CLASS_QUEST.calling)?.status)
    .toBe('active');
  await page.screenshot({ path: path.join(outDir, 'm6-class-quests.png') });
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: 'Complete The Calling' }).click();
  await hideDebug(page);
  await talk(page);
  await giver
    .getByRole('listitem', { name: 'The Calling' })
    .getByRole('button', { name: 'Turn in' })
    .click();
  await expect(page.getByRole('dialog', { name: 'Choose a class' })).toBeVisible();
  await page.screenshot({ path: path.join(outDir, 'm6-class-choice.png') });
});

test('captures a Warrior using Whirlwind', async ({ page }) => {
  await hall(page, 'warrior');
  await cast(page, 'KeyR', 'whirlwind');
  await page.waitForTimeout(150);
  await page.screenshot({ path: path.join(outDir, 'm6-warrior-whirlwind.png') });
});

test('captures an Archer using Multi-Shot', async ({ page }) => {
  await hall(page, 'archer');
  await cast(page, 'KeyQ', 'multi-shot');
  await page.waitForTimeout(220);
  await page.screenshot({ path: path.join(outDir, 'm6-archer-multishot.png') });
});

test('captures a Mage using Meteor', async ({ page }) => {
  await hall(page, 'mage');
  await cast(page, 'KeyR', 'meteor');
  await page.waitForTimeout(500);
  await page.screenshot({ path: path.join(outDir, 'm6-mage-meteor.png') });
});
