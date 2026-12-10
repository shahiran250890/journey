import { expect, test, type Page } from '@playwright/test';
import {
  QUEST,
  SAVE_VERSION,
  accept,
  debugButton,
  gameReady,
  leaveGame,
  probe,
  questStatus,
  readSlot,
  start,
  step,
  talk,
  writeSlot,
} from './m5.helpers.ts';

async function teleportTo(page: Page, x: number, y: number): Promise<void> {
  await page.getByRole('textbox', { name: 'Teleport X' }).fill(String(x));
  await page.getByRole('textbox', { name: 'Teleport Y' }).fill(String(y));
  await page.getByRole('button', { name: 'Go', exact: true }).click();
  await expect
    .poll(async () => {
      const now = await step(page, 0, 0, 1);
      return Math.hypot(now.x - x, now.y - y) < 0.05;
    })
    .toBe(true);
}

test('the boss wakes and fights back when shot from where QA killed it for free', async ({
  page,
}) => {
  await start(page);
  await debugButton(page, 'Dungeon hall');
  await expect.poll(async () => (await step(page)).zoneId).toBe('dungeon');
  // QA p7 stood here, about 6.9 tiles from the boss, and was never attacked.
  await teleportTo(page, 10, 11.9);
  await page.keyboard.press('Digit3');
  await expect
    .poll(async () => (await step(page, 0, 0, 2)).boss?.engaged ?? false, { timeout: 20_000 })
    .toBe(true);
  await expect(page.getByRole('region', { name: 'Boss' })).toContainText('Cave Warden');
  // Standing still, it reaches the player and lands a telegraphed hit.
  const full = (await probe(page)).hp;
  await expect
    .poll(async () => (await step(page, 0, 0, 4)).hp, { timeout: 20_000 })
    .toBeLessThan(full);
});

test('a full bag blocks the turn-in with a message until there is room', async ({ page }) => {
  await start(page);
  for (let index = 0; index < 20; index += 1) await debugButton(page, 'Random loot roll');
  await expect.poll(async () => (await step(page)).bag.length).toBe(20);
  await talk(page);
  await accept(page, 'Thin the Pack', QUEST.wolves);
  await page.getByRole('button', { name: 'Complete Thin the Pack' }).click();
  await expect.poll(() => questStatus(page, QUEST.wolves)).toBe('ready');
  const giver = page.getByRole('dialog', { name: 'Elder Maren' });
  const row = giver.getByRole('listitem', { name: 'Thin the Pack' });
  await expect(row.getByRole('alert')).toContainText('Your bag is full');
  await expect(row.getByRole('button', { name: 'Turn in' })).toBeDisabled();
  const groundBefore = (await probe(page)).ground.length;

  await debugButton(page, 'Clear inventory');
  await expect(row.getByRole('alert')).toBeHidden();
  await row.getByRole('button', { name: 'Turn in' }).click();
  await expect.poll(() => questStatus(page, QUEST.wolves)).toBe('done');
  const after = await probe(page);
  expect(after.ground.length).toBe(groundBefore);
  expect(after.bag.some((item) => item.slot === 'boots' && item.rarity === 'rare')).toBe(true);
});

test('a ready quest has no Abandon button in the log', async ({ page }) => {
  await start(page);
  await talk(page);
  await accept(page, 'Thin the Pack', QUEST.wolves);
  await accept(page, 'Moonleaf for the Healer', QUEST.herbs);
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: 'Complete Thin the Pack' }).click();
  await expect.poll(() => questStatus(page, QUEST.wolves)).toBe('ready');
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  await page.keyboard.press('KeyL');
  const log = page.getByRole('dialog', { name: 'Quest log' });
  const ready = log.getByRole('listitem', { name: 'Thin the Pack' });
  await expect(ready).toContainText('can no longer be abandoned');
  await expect(ready.getByRole('button', { name: 'Abandon' })).toHaveCount(0);
  await expect(
    log
      .getByRole('listitem', { name: 'Moonleaf for the Healer' })
      .getByRole('button', { name: 'Abandon' }),
  ).toBeVisible();
});

test('a reload keeps a dead boss dead and loads outside the hall', async ({ page }) => {
  await start(page);
  await debugButton(page, 'Boss room');
  await expect.poll(async () => (await step(page)).zoneId).toBe('dungeon');
  await debugButton(page, 'Kill boss');
  await expect.poll(async () => (await step(page)).boss?.alive).toBe(false);
  await debugButton(page, 'Save now');
  await expect
    .poll(async () => {
      const world = (await readSlot(page))?.data.world as { bossRespawnTicks?: number };
      return world?.bossRespawnTicks ?? 0;
    })
    .toBeGreaterThan(0);
  await page.reload();
  await gameReady(page);
  await expect.poll(async () => (await step(page)).zoneId, { timeout: 15_000 }).toBe('dungeon');
  const loaded = await probe(page);
  expect(loaded.boss?.alive).toBe(false);
  // Saved in the Warden's Hall: loaded at the dungeon entrance (10, 23.5).
  expect(loaded.y).toBeGreaterThan(20);
});

test('a save with duplicate quest ids shows the corrupt-save message', async ({ page }) => {
  await start(page);
  await debugButton(page, 'Save now');
  await expect.poll(async () => (await readSlot(page))?.version).toBe(SAVE_VERSION);
  const stored = await readSlot(page);
  if (!stored) throw new Error('no save');
  await leaveGame(page);
  await writeSlot(page, {
    version: SAVE_VERSION,
    data: {
      ...stored.data,
      quests: [
        { id: QUEST.wolves, status: 'active', progress: 3 },
        { id: QUEST.wolves, status: 'done', progress: 10 },
      ],
    },
  });
  await page.goto('/?debug=1');
  await gameReady(page);
  await expect(page.getByRole('status').filter({ hasText: 'could not be read' })).toBeVisible();
  const fresh = await step(page);
  expect(fresh.quests.every((quest) => quest.status === 'available')).toBe(true);
});
