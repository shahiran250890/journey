import { expect, test, type Page } from '@playwright/test';
import { debugButton, start } from './m5.helpers.ts';
import { holdSim, step6 } from './m6.helpers.ts';

interface FixProbe {
  zoneId: string;
  tick: number;
  level: number;
  mountGrade: string | null;
  hiddenDungeonOpen: boolean;
  notices: string[];
}

const WARNING = 'much stronger than in the regular dungeon';
const OPENED = 'The stone opens';

function panel(page: Page) {
  return page.getByRole('region', { name: 'Developer debug panel' });
}

async function p(page: Page, x = 0, y = 0, ticks = 2): Promise<FixProbe> {
  return (await step6(page, x, y, ticks)) as unknown as FixProbe;
}

/** Advance in chunks of at most 20 ticks, the cap of one advance call. */
async function advance(page: Page, ticks: number): Promise<FixProbe> {
  let s = await p(page, 0, 0, 1);
  for (let left = ticks; left > 0; left -= 20) s = await p(page, 0, 0, Math.min(20, left));
  return s;
}

async function begin(page: Page): Promise<void> {
  await start(page);
  await holdSim(page, true);
  if (!(await panel(page).getByLabel('God mode').isChecked())) {
    await panel(page).getByLabel('God mode').click();
  }
  await p(page);
}

async function setLevel(page: Page, level: number): Promise<void> {
  await panel(page).getByLabel('Level', { exact: true }).fill(String(level));
  await panel(page).getByRole('button', { name: 'Set level' }).click();
  await expect.poll(async () => (await p(page)).level).toBe(level);
}

async function zone(page: Page, button: string, id: string): Promise<void> {
  await debugButton(page, button);
  await expect.poll(async () => (await p(page)).zoneId).toBe(id);
  await advance(page, 20);
}

async function at(page: Page, x: number, y: number): Promise<void> {
  await panel(page).getByLabel('Teleport X').fill(String(x));
  await panel(page).getByLabel('Teleport Y').fill(String(y));
  await debugButton(page, 'Go');
  await advance(page, 20);
}

async function travel(page: Page, x: number, y: number, destination: string): Promise<FixProbe> {
  for (let i = 0; i < 80; i += 1) {
    const s = await p(page, x, y, 1);
    if (s.zoneId === destination) return s;
  }
  throw new Error('did not reach ' + destination);
}

test('M10 fix: a low-level character is warned at the entrance and once on entry, and can still enter', async ({
  page,
}) => {
  await begin(page);
  await setLevel(page, 5);
  await zone(page, 'Hidden entrance', 'wilds');
  await at(page, 34.5, 7);
  const prompt = page.getByRole('region', { name: 'Hidden entrance' });
  await expect(prompt).toContainText(WARNING);
  await expect(prompt).toContainText('You can still enter');
  await prompt.getByRole('button', { name: 'E — Lay a hand on the sealed stone' }).click();
  await expect.poll(async () => (await p(page)).hiddenDungeonOpen).toBe(true);
  await expect(prompt).toContainText(WARNING);
  await travel(page, 0, -1, 'hidden-dungeon');
  let s = await advance(page, 4);
  expect(s.zoneId).toBe('hidden-dungeon');
  expect(s.notices.filter((n) => n.includes(WARNING))).toHaveLength(1);
  await expect(page.locator('.loot-toasts')).toContainText(WARNING);
  s = await advance(page, 90);
  expect(s.notices.filter((n) => n.includes(WARNING))).toHaveLength(0);
});

test('M10 fix: a level 8 character gets no warning at the entrance or inside', async ({ page }) => {
  await begin(page);
  await setLevel(page, 8);
  await zone(page, 'Hidden entrance', 'wilds');
  await at(page, 34.5, 7);
  const prompt = page.getByRole('region', { name: 'Hidden entrance' });
  await expect(prompt).toBeVisible();
  await expect(prompt).not.toContainText(WARNING);
  await zone(page, 'Whispering Hollow', 'hidden-dungeon');
  const s = await advance(page, 2);
  expect(s.notices.filter((n) => n.includes(WARNING))).toHaveLength(0);
});

test('M10 fix: the stone-opens notice expires after 80 ticks across the Hollow and back', async ({
  page,
}) => {
  await begin(page);
  await zone(page, 'Hidden entrance', 'wilds');
  await at(page, 34.5, 7);
  const prompt = page.getByRole('region', { name: 'Hidden entrance' });
  await prompt.getByRole('button', { name: 'E — Lay a hand on the sealed stone' }).click();
  await expect.poll(async () => (await p(page)).hiddenDungeonOpen).toBe(true);
  const opened = (await p(page, 0, 0, 1)).tick;
  expect((await p(page)).notices.some((n) => n.includes(OPENED))).toBe(true);
  await travel(page, 0, -1, 'hidden-dungeon');
  await travel(page, 0, 1, 'wilds');
  let s = await p(page, 0, 0, 1);
  expect(s.zoneId).toBe('wilds');
  // Back in the Wilds well before 80 ticks have passed: the notice is still shown.
  expect(s.tick).toBeLessThan(opened + 60);
  expect(s.notices.some((n) => n.includes(OPENED))).toBe(true);
  while (s.tick < opened + 76) s = await advance(page, Math.min(20, opened + 76 - s.tick));
  expect(s.notices.some((n) => n.includes(OPENED))).toBe(true);
  s = await advance(page, 8);
  expect(s.tick).toBeGreaterThan(opened + 80);
  expect(s.notices.some((n) => n.includes(OPENED))).toBe(false);
  s = await advance(page, 200);
  expect(s.notices.some((n) => n.includes(OPENED))).toBe(false);
  expect(s.tick).toBeGreaterThan(opened + 80);
  expect(s.notices.some((n) => n.includes(OPENED))).toBe(false);
});

test('M10 fix: the mount quest does not promise the Common mount to an Epic mount owner', async ({
  page,
}) => {
  await begin(page);
  await setLevel(page, 6);
  await zone(page, 'Whispering Hollow', 'hidden-dungeon');
  await debugButton(page, 'Epic mount drop');
  await expect.poll(async () => (await p(page)).mountGrade).toBe('epic');
  await zone(page, 'Town', 'town');
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  await page.keyboard.press('KeyE');
  const dialog = page.getByRole('dialog', { name: 'Elder Maren' });
  await expect(dialog).toBeVisible();
  const row = dialog.getByRole('listitem', { name: 'A Steed for the Road' });
  await expect(row).toContainText('You already have a better mount (your Epic mount)');
  await expect(row).toContainText('Common mount (not granted: you already have a better mount)');
  await expect(row).not.toContainText('the Common mount is yours');
  await row.getByRole('button', { name: 'Accept' }).click();
  await page.keyboard.press('Escape');
  await debugButton(page, 'Complete A Steed for the Road');
  await p(page);
  await zone(page, 'Town', 'town');
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  await page.keyboard.press('KeyE');
  await expect(dialog).toBeVisible();
  await expect(row.getByRole('button', { name: 'Turn in' })).toBeVisible();
  await row.getByRole('button', { name: 'Turn in' }).click();
  await p(page);
  expect((await p(page)).mountGrade).toBe('epic');
  await expect(row).toContainText('did not replace it');
});
