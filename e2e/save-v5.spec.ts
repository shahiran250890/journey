import { expect, test, type Page } from '@playwright/test';
import { debugButton, start } from './m5.helpers.ts';

interface Stored {
  version: number;
  data: Record<string, unknown>;
}

async function readSlot(page: Page): Promise<Stored | null> {
  return page.evaluate(
    () =>
      new Promise<Stored | null>((resolve, reject) => {
        const open = indexedDB.open('mmorpg-poc', 1);
        open.onerror = () => reject(open.error ?? new Error('open failed'));
        open.onsuccess = () => {
          const db = open.result;
          const request = db.transaction('saves', 'readonly').objectStore('saves').get('slot-1');
          request.onsuccess = () => {
            db.close();
            resolve((request.result as Stored | undefined) ?? null);
          };
          request.onerror = () => reject(request.error ?? new Error('get failed'));
        };
      }),
  );
}

async function writeSlot(page: Page, record: Stored): Promise<void> {
  await page.evaluate(
    (value) =>
      new Promise<void>((resolve, reject) => {
        const open = indexedDB.open('mmorpg-poc', 1);
        open.onerror = () => reject(open.error ?? new Error('open failed'));
        open.onsuccess = () => {
          const db = open.result;
          const tx = db.transaction('saves', 'readwrite');
          tx.objectStore('saves').put(value, 'slot-1');
          tx.oncomplete = () => {
            db.close();
            resolve();
          };
          tx.onerror = () => reject(tx.error ?? new Error('put failed'));
        };
      }),
    record,
  );
}

async function savedRecord(page: Page): Promise<Stored> {
  await start(page);
  await debugButton(page, 'Save now');
  await expect.poll(async () => (await readSlot(page))?.version).toBe(5);
  const stored = await readSlot(page);
  if (!stored) throw new Error('no save written');
  // Leave the game for a same-origin page with no game on it, so the game's
  // unload flush cannot overwrite the record the test is about to plant.
  await page.route('**/blank-for-save-test', (route) =>
    route.fulfill({ contentType: 'text/html', body: '<!doctype html><title>blank</title>' }),
  );
  await page.goto('/blank-for-save-test');
  return stored;
}

test('writes a clamped save back to IndexedDB as soon as it loads', async ({ page }) => {
  const stored = await savedRecord(page);
  await writeSlot(page, {
    version: 5,
    data: { ...stored.data, gold: -50, world: { bossDefeated: true, bossKills: 5_000_000 } },
  });
  await page.goto('/?debug=1');
  await expect.poll(async () => (await readSlot(page))?.data.gold, { timeout: 15_000 }).toBe(0);
  const fixed = await readSlot(page);
  expect(fixed?.data.world).toEqual({ bossDefeated: true, bossKills: 1_000_000 });
});

test('migrates a version 4 save to version 5 and writes it back', async ({ page }) => {
  const stored = await savedRecord(page);
  const old: Record<string, unknown> = { ...stored.data, revision: 4 };
  delete old.gold;
  delete old.quests;
  delete old.world;
  await writeSlot(page, { version: 4, data: old });
  await page.goto('/?debug=1');
  await expect.poll(async () => (await readSlot(page))?.version, { timeout: 15_000 }).toBe(5);
  const migrated = await readSlot(page);
  expect(migrated?.data.gold).toBe(0);
  // The game writes back its running log: every shipped quest, all available.
  const quests = migrated?.data.quests as { status: string; progress: number }[];
  expect(quests).toHaveLength(3);
  expect(quests.every((quest) => quest.status === 'available' && quest.progress === 0)).toBe(true);
  expect(migrated?.data.world).toEqual({ bossDefeated: false, bossKills: 0 });
});
