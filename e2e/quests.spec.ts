import { expect, test } from '@playwright/test';
import {
  QUEST,
  accept,
  debugButton,
  probe,
  questStatus,
  start,
  step,
  talk,
  turnIn,
  goTown,
} from './m5.helpers.ts';

test('accepts a quest from Elder Maren, completes it, turns it in, and gets paid', async ({
  page,
}) => {
  await start(page);
  // The town respawn stands in talk range of the quest giver.
  await talk(page);
  const giver = page.getByRole('dialog', { name: 'Elder Maren' });
  await expect(giver.getByRole('listitem', { name: 'Thin the Pack' })).toContainText(
    '120 XP · 40 gold · Rare boots',
  );
  await accept(page, 'Thin the Pack', QUEST.wolves);
  // Esc closes the conversation; gameplay keys work again.
  await page.keyboard.press('Escape');
  await expect(giver).toBeHidden();

  // L opens the quest log with the accepted quest and its progress.
  await page.keyboard.press('KeyL');
  const log = page.getByRole('dialog', { name: 'Quest log' });
  await expect(log).toBeVisible();
  await expect(log.getByRole('listitem', { name: 'Thin the Pack' })).toContainText('0/10 slain');
  await page.keyboard.press('KeyL');
  await expect(log).toBeHidden();
  await expect(page.getByRole('region', { name: 'Quest tracker' })).toContainText(
    'Thin the Pack: 0/10 slain',
  );

  // Real kills count: the overworld has three wolves.
  await debugButton(page, 'Overworld');
  await expect.poll(async () => (await step(page)).zoneId).toBe('overworld');
  await debugButton(page, 'Kill all');
  await expect
    .poll(async () => (await step(page)).quests.find((q) => q.id === QUEST.wolves)?.progress)
    .toBe(3);

  // The debug panel finishes the rest of the objective.
  await page.getByRole('button', { name: 'Complete Thin the Pack' }).click();
  await expect.poll(() => questStatus(page, QUEST.wolves)).toBe('ready');
  await expect(page.getByRole('region', { name: 'Quest tracker' })).toContainText(
    'done, return to Elder Maren',
  );

  await goTown(page);
  const before = await probe(page);
  await talk(page);
  await turnIn(page, 'Thin the Pack', QUEST.wolves);
  await expect.poll(async () => (await step(page)).gold).toBe(before.gold + 40);
  const after = await probe(page);
  expect(after.xp).toBe(before.xp + 120);
  expect(after.bag.some((item) => item.slot === 'boots' && item.rarity === 'rare')).toBe(true);
  await expect(page.getByLabel('Gold')).toHaveText('40 gold');
  await expect(giver.getByRole('listitem', { name: 'Thin the Pack' })).toContainText('Completed');
});

test('gathers a Moonleaf herb by walking onto it while the herb quest is active', async ({
  page,
}) => {
  await start(page);
  await talk(page);
  await accept(page, 'Moonleaf for the Healer', QUEST.herbs);
  await page.keyboard.press('Escape');
  await debugButton(page, 'Overworld');
  await expect.poll(async () => (await step(page)).zoneId).toBe('overworld');
  const herb = (await step(page)).herbs[0];
  if (!herb) throw new Error('no herbs in the overworld');
  // Stand just beside the herb, then walk onto it.
  await page.getByRole('textbox', { name: 'Teleport X' }).fill(String(herb.x + 1.5));
  await page.getByRole('textbox', { name: 'Teleport Y' }).fill(String(herb.y));
  await page.getByRole('button', { name: 'Go', exact: true }).click();
  await expect
    .poll(async () => {
      const now = await step(page);
      return Math.abs(now.x - (herb.x + 1.5)) < 0.01;
    })
    .toBe(true);
  await expect
    .poll(
      async () => {
        const now = await step(page, -1, 0, 3);
        return now.quests.find((quest) => quest.id === QUEST.herbs)?.progress;
      },
      { timeout: 20_000 },
    )
    .toBe(1);
  const after = await probe(page);
  expect(after.herbs.find((candidate) => candidate.id === herb.id)?.ready).toBe(false);
  expect(after.notices.some((text) => text.includes('Moonleaf herb 1/5'))).toBe(true);
});
