import { expect, test, type Page } from '@playwright/test';
import { debugButton, leaveGame, readSlot, start, writeSlot, type Stored } from './m5.helpers.ts';

async function savedRecord(page: Page): Promise<Stored> {
  await start(page);
  await debugButton(page, 'Save now');
  await expect.poll(async () => (await readSlot(page))?.version).toBe(6);
  const stored = await readSlot(page);
  if (!stored) throw new Error('no save written');
  await leaveGame(page);
  return stored;
}

test('writes a clamped save back to IndexedDB as soon as it loads', async ({ page }) => {
  const stored = await savedRecord(page);
  await writeSlot(page, {
    version: 6,
    data: {
      ...stored.data,
      gold: -50,
      world: { bossDefeated: true, bossKills: 5_000_000, bossRespawnTicks: 0 },
    },
  });
  await page.goto('/?debug=1');
  await expect.poll(async () => (await readSlot(page))?.data.gold, { timeout: 15_000 }).toBe(0);
  const fixed = await readSlot(page);
  expect(fixed?.data.world).toEqual({
    bossDefeated: true,
    bossKills: 1_000_000,
    bossRespawnTicks: 0,
  });
});

test('migrates a version 4 save to version 6 and writes it back', async ({ page }) => {
  const stored = await savedRecord(page);
  const old: Record<string, unknown> = { ...stored.data, revision: 4 };
  delete old.gold;
  delete old.quests;
  delete old.world;
  await writeSlot(page, { version: 4, data: old });
  await page.goto('/?debug=1');
  await expect.poll(async () => (await readSlot(page))?.version, { timeout: 15_000 }).toBe(6);
  const migrated = await readSlot(page);
  expect(migrated?.data.gold).toBe(0);
  // The game writes back its running log: every shipped quest, all available.
  const quests = migrated?.data.quests as { status: string; progress: number }[];
  expect(quests).toHaveLength(3);
  expect(quests.every((quest) => quest.status === 'available' && quest.progress === 0)).toBe(true);
  expect(migrated?.data.world).toEqual({ bossDefeated: false, bossKills: 0, bossRespawnTicks: 0 });
});

test('migrates a version 5 save to version 6 with the boss alive', async ({ page }) => {
  const stored = await savedRecord(page);
  const world = { bossDefeated: true, bossKills: 2 };
  await writeSlot(page, { version: 5, data: { ...stored.data, revision: 5, world } });
  await page.goto('/?debug=1');
  await expect.poll(async () => (await readSlot(page))?.version, { timeout: 15_000 }).toBe(6);
  const migrated = await readSlot(page);
  expect(migrated?.data.world).toEqual({ ...world, bossRespawnTicks: 0 });
});
