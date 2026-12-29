import { expect, test, type Page } from '@playwright/test';
import {
  SAVE_VERSION,
  asVersion6,
  asVersion7,
  asVersion8,
  debugButton,
  leaveGame,
  readSlot,
  start,
  writeSlot,
  type Stored,
} from './m5.helpers.ts';

async function savedRecord(page: Page): Promise<Stored> {
  await start(page);
  await debugButton(page, 'Save now');
  await expect.poll(async () => (await readSlot(page))?.version).toBe(SAVE_VERSION);
  const stored = await readSlot(page);
  if (!stored) throw new Error('no save written');
  await leaveGame(page);
  return stored;
}

test('writes a clamped save back to IndexedDB as soon as it loads', async ({ page }) => {
  const stored = await savedRecord(page);
  await writeSlot(page, {
    version: SAVE_VERSION,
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

test('migrates a version 4 save to the current version and writes it back', async ({ page }) => {
  const stored = await savedRecord(page);
  const old: Record<string, unknown> = { ...asVersion6(stored.data), revision: 4 };
  delete old.gold;
  delete old.quests;
  delete old.world;
  await writeSlot(page, { version: 4, data: old });
  await page.goto('/?debug=1');
  await expect
    .poll(async () => (await readSlot(page))?.version, { timeout: 15_000 })
    .toBe(SAVE_VERSION);
  const migrated = await readSlot(page);
  expect(migrated?.data.gold).toBe(0);
  expect(migrated?.data.class).toBeNull();
  // The game writes back its running log: every shipped quest, all available.
  const quests = migrated?.data.quests as { status: string; progress: number }[];
  expect(quests).toHaveLength(6);
  expect(quests.every((quest) => quest.status === 'available' && quest.progress === 0)).toBe(true);
  expect(migrated?.data.world).toEqual({ bossDefeated: false, bossKills: 0, bossRespawnTicks: 0 });
});

test('migrates a version 5 save to the current version with the boss alive', async ({ page }) => {
  const stored = await savedRecord(page);
  const world = { bossDefeated: true, bossKills: 2 };
  await writeSlot(page, {
    version: 5,
    data: { ...asVersion6(stored.data), revision: 5, world },
  });
  await page.goto('/?debug=1');
  await expect
    .poll(async () => (await readSlot(page))?.version, { timeout: 15_000 })
    .toBe(SAVE_VERSION);
  const migrated = await readSlot(page);
  expect(migrated?.data.world).toEqual({ ...world, bossRespawnTicks: 0 });
});

test('migrates a version 6 save to the current version as a classless character', async ({
  page,
}) => {
  const stored = await savedRecord(page);
  await writeSlot(page, { version: 6, data: { ...asVersion6(stored.data), gold: 42 } });
  await page.goto('/?debug=1');
  await expect
    .poll(async () => (await readSlot(page))?.version, { timeout: 15_000 })
    .toBe(SAVE_VERSION);
  const migrated = await readSlot(page);
  expect(migrated?.data.gold).toBe(42);
  expect(migrated?.data.class).toBeNull();
  expect(migrated?.data.classChoicePending).toBe(false);
  expect(migrated?.data.ground).toEqual([]);
});

test('clamps a 1e308 timer instead of rejecting the save', async ({ page }) => {
  const stored = await savedRecord(page);
  const world = stored.data.world as Record<string, unknown>;
  await writeSlot(page, {
    version: SAVE_VERSION,
    data: { ...stored.data, gold: 7, world: { ...world, bossRespawnTicks: 1e308 } },
  });
  await page.goto('/?debug=1');
  // Clamped (at most the 72,000-tick limit, then to the boss's own respawn time), not rejected.
  const ticks = async () =>
    ((await readSlot(page))?.data.world as { bossRespawnTicks: number }).bossRespawnTicks;
  await expect.poll(ticks, { timeout: 15_000 }).toBeLessThanOrEqual(72_000);
  expect(await ticks()).toBeGreaterThanOrEqual(0);
  expect((await readSlot(page))?.data.gold).toBe(7);
  await expect(page.getByRole('status').filter({ hasText: 'could not be read' })).toHaveCount(0);
});

test('migrates a version 7 save to the current version with a full mana bar', async ({ page }) => {
  const stored = await savedRecord(page);
  await writeSlot(page, { version: 7, data: { ...asVersion7(stored.data), gold: 9 } });
  await page.goto('/?debug=1');
  await expect
    .poll(async () => (await readSlot(page))?.version, { timeout: 15_000 })
    .toBe(SAVE_VERSION);
  const migrated = await readSlot(page);
  expect(migrated?.data.gold).toBe(9);
  expect(migrated?.data.skillCooldowns).toEqual({});
  // Written back clamped to the real bar: 20 + 2 per INT at level 1 (INT 10).
  expect(migrated?.data.mana).toBe(40);
});

test('migrates a version 8 save into slot 1 of the three slots', async ({ page }) => {
  const stored = await savedRecord(page);
  expect(stored.data.playTicks).toEqual(expect.any(Number));
  expect(stored.data.savedAt).toEqual(expect.any(Number));
  await writeSlot(page, { version: 8, data: { ...asVersion8(stored.data), gold: 31 } });
  await page.goto('/?debug=1');
  await expect
    .poll(async () => (await readSlot(page))?.version, { timeout: 15_000 })
    .toBe(SAVE_VERSION);
  const migrated = await readSlot(page);
  expect(migrated?.data.gold).toBe(31);
  // The write-back stamps a save time; time played starts counting from zero.
  expect(migrated?.data.savedAt).toEqual(expect.any(Number));
  expect(migrated?.data.playTicks).toEqual(expect.any(Number));
  expect(await readSlot(page, 'slot-2')).toBeNull();
  expect(await readSlot(page, 'slot-3')).toBeNull();
});
