import { readFile } from 'node:fs/promises';
import { expect, test, type Page } from '@playwright/test';
import {
  BOOT_TIMEOUT,
  SAVE_VERSION,
  asVersion8,
  debugButton,
  leaveGame,
  readSlot,
  start,
  waitForBoot,
  writeSlot,
  type Stored,
} from './m5.helpers.ts';

const TITLE = '/?debug=1&title=1';

/** A real current-version record from the running game, with the page left. */
async function savedRecord(page: Page): Promise<Stored> {
  await start(page);
  await debugButton(page, 'Save now');
  await expect.poll(async () => (await readSlot(page))?.version).toBe(SAVE_VERSION);
  const stored = await readSlot(page);
  if (!stored) throw new Error('no save written');
  await leaveGame(page);
  return stored;
}

function slotCard(page: Page, n: number) {
  return page.getByRole('article', { name: `Slot ${n}` });
}

async function openTitle(page: Page): Promise<void> {
  await page.goto(TITLE);
  await expect(page.getByRole('heading', { name: 'Browser MMORPG' })).toBeVisible({
    timeout: BOOT_TIMEOUT,
  });
  await expect(slotCard(page, 3)).toBeVisible();
}

test('the title screen shows three empty slots and the save limits, and starts a new game in a chosen slot', async ({
  page,
}) => {
  await openTitle(page);
  for (const n of [1, 2, 3]) await expect(slotCard(page, n)).toContainText('Empty');
  await expect(page.getByRole('button', { name: /Continue/ })).toBeDisabled();
  const limits = page.getByRole('region', { name: 'Known limits' });
  await expect(limits).toContainText('Saves can be edited by a determined user.');
  await expect(limits).toContainText('Saves are lost if site or browser data is cleared.');

  await page.getByRole('button', { name: /New Game/ }).click();
  await expect(
    page.getByRole('heading', { name: 'Choose a slot for the new character' }),
  ).toBeVisible();
  await slotCard(page, 2).getByRole('button', { name: 'Start here' }).click();
  await waitForBoot(page);
  // The new game is written at once, in slot 2 only.
  await expect.poll(async () => (await readSlot(page, 'slot-2'))?.version).toBe(SAVE_VERSION);
  expect(await readSlot(page, 'slot-1')).toBeNull();

  await page.getByRole('button', { name: 'Menu', exact: true }).click();
  const menu = page.getByRole('dialog', { name: 'Game menu' });
  await expect(menu).toContainText('Slot 2');
  await expect(menu).toContainText('Saves are lost if site or browser data is cleared.');
  await menu.getByRole('button', { name: 'Save and return to title' }).click();
  await expect(slotCard(page, 2)).toContainText('Level 1 Classless', { timeout: BOOT_TIMEOUT });
  await expect(slotCard(page, 2)).toContainText(/Saved \w/);
  await expect(page.getByRole('button', { name: /Continue/ })).toContainText('Slot 2');
});

test('New Game on a used slot asks before overwriting it', async ({ page }) => {
  const stored = await savedRecord(page);
  await writeSlot(page, { version: SAVE_VERSION, data: { ...stored.data, gold: 500 } });
  await openTitle(page);
  await expect(slotCard(page, 1)).toContainText('500 gold');

  await page.getByRole('button', { name: /New Game/ }).click();
  await slotCard(page, 1).getByRole('button', { name: 'Overwrite…' }).click();
  const confirm = page.getByRole('dialog', { name: 'Overwrite Slot 1?' });
  await expect(confirm).toContainText('Slot 1 holds a Level 1 Classless.');
  await confirm.getByRole('button', { name: 'Cancel' }).click();
  await expect(confirm).toHaveCount(0);
  expect((await readSlot(page))?.data.gold).toBe(500);

  await slotCard(page, 1).getByRole('button', { name: 'Overwrite…' }).click();
  await confirm.getByRole('button', { name: 'Overwrite and start' }).click();
  await waitForBoot(page);
  await expect.poll(async () => (await readSlot(page))?.data.gold).toBe(0);
});

test('Continue opens the most recently saved slot', async ({ page }) => {
  const stored = await savedRecord(page);
  await writeSlot(page, {
    version: SAVE_VERSION,
    data: { ...stored.data, savedAt: 1_000, gold: 1 },
  });
  await writeSlot(
    page,
    { version: SAVE_VERSION, data: { ...stored.data, savedAt: 2_000, gold: 3 } },
    'slot-3',
  );
  await openTitle(page);
  const resume = page.getByRole('button', { name: /Continue/ });
  await expect(resume).toContainText('Slot 3');
  await resume.click();
  await waitForBoot(page);
  await expect(page.locator('.hud-gold')).toHaveText('3 gold');
  await page.getByRole('button', { name: 'Menu', exact: true }).click();
  const menu = page.getByRole('dialog', { name: 'Game menu' });
  await menu.getByRole('button', { name: 'Save now' }).click();
  await expect(menu).toContainText('Saved.');
  expect(((await readSlot(page, 'slot-3'))?.data.savedAt as number) > 2_000).toBe(true);
  expect((await readSlot(page, 'slot-1'))?.data.savedAt).toBe(1_000);
});

test('exports a slot to a file and imports files into another slot, refusing bad ones', async ({
  page,
}) => {
  const stored = await savedRecord(page);
  await writeSlot(page, { version: SAVE_VERSION, data: { ...stored.data, gold: 77 } });
  await openTitle(page);

  const downloading = page.waitForEvent('download');
  await slotCard(page, 1).getByRole('button', { name: 'Export' }).click();
  const download = await downloading;
  expect(download.suggestedFilename()).toMatch(
    /^journey-slot-1-\d{4}-\d\d-\d\d-\d\d-\d\d-\d\d\.json$/,
  );
  const text = await readFile(await download.path(), 'utf8');
  const file = JSON.parse(text) as { game: string; format: number; record: Stored };
  expect(file).toMatchObject({ game: 'journey-mmorpg-poc', format: 1 });
  expect(file.record.data.gold).toBe(77);

  const importInto = async (n: number, name: string, body: string) => {
    const choosing = page.waitForEvent('filechooser');
    await slotCard(page, n).getByRole('button', { name: 'Import' }).click();
    await (
      await choosing
    ).setFiles({ name, mimeType: 'application/json', buffer: Buffer.from(body) });
  };

  await importInto(3, 'save.json', text);
  await expect(page.getByRole('status')).toHaveText('Imported into Slot 3.');
  await expect(slotCard(page, 3)).toContainText('77 gold');
  expect((await readSlot(page, 'slot-3'))?.data.gold).toBe(77);

  // A used slot asks before an import replaces it; a version 8 file is migrated.
  const v8 = {
    ...file,
    record: { version: 8, data: { ...asVersion8(file.record.data), gold: 12 } },
  };
  await importInto(3, 'old.json', JSON.stringify(v8));
  const replace = page.getByRole('dialog', { name: 'Replace Slot 3 with the imported save?' });
  await replace.getByRole('button', { name: 'Replace with import' }).click();
  await expect(page.getByRole('status')).toHaveText(
    'Imported into Slot 3 (updated from save version 8).',
  );
  await expect(slotCard(page, 3)).toContainText('12 gold');
  expect((await readSlot(page, 'slot-3'))?.version).toBe(SAVE_VERSION);

  await importInto(2, 'notes.txt', 'hello');
  await expect(page.getByRole('status')).toHaveText(
    'Import failed: The file is not a save file (not JSON).',
  );
  const damaged = {
    ...file,
    record: { version: SAVE_VERSION, data: { ...file.record.data, level: 'x' } },
  };
  await importInto(2, 'bad.json', JSON.stringify(damaged));
  await expect(page.getByRole('status')).toHaveText(
    'Import failed: The save in the file is damaged and cannot be used.',
  );
  await expect(slotCard(page, 2)).toContainText('Empty');
  expect(await readSlot(page, 'slot-2')).toBeNull();
});
