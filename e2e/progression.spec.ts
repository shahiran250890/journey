import { waitForBoot } from './m5.helpers.ts';
import { expect, test, type Page } from '@playwright/test';

interface Probe {
  tick: number;
  x: number;
  y: number;
}

test('levels up, allocates on the character sheet, and reloads the save', async ({ page }) => {
  test.setTimeout(60_000);
  await page.goto('/?debug=1');
  await waitForBoot(page);
  await expect(page.locator('.hud-kicker')).toHaveText('Level 1 · Classless');
  await expect(page.locator('.xp-value')).toHaveText('0/100');
  await expect.poll(() => probe(page)).toMatchObject({ x: expect.any(Number) });

  await page.locator('canvas').click();
  await page.keyboard.press('KeyC');
  const sheet = page.getByRole('dialog', { name: 'Character sheet' });
  await expect(sheet).toBeVisible();
  await expect(sheet.getByRole('listitem', { name: 'STR 10' })).toBeVisible();
  const dodge = page.locator('.hud-cooldowns');
  await expect.poll(async () => overlaps(dodge, sheet)).toBe(false);

  await page.keyboard.down('KeyW');
  const heldStart = await probe(page);
  await waitForTicks(page, 8);
  const held = await probe(page);
  expect(Math.hypot(held.x - heldStart.x, held.y - heldStart.y)).toBe(0);
  await page.keyboard.up('KeyW');

  await page.keyboard.press('Escape');
  await expect(sheet).toHaveCount(0);
  await page.locator('canvas').click();
  await page.keyboard.down('KeyW');
  const origin = await probe(page);
  await expect
    .poll(async () => {
      const now = await probe(page);
      return Math.hypot(now.x - origin.x, now.y - origin.y);
    })
    .toBeGreaterThan(0.2);
  await page.keyboard.up('KeyW');

  await page.getByRole('button', { name: 'Grant', exact: true }).click();
  await expect(page.locator('.hud-kicker')).toHaveText('Level 2 · Classless');
  await expect(page.locator('.xp-value')).toHaveText('0/120');
  await expect(page.locator('.hp-value')).toHaveText('136/136');

  await page.keyboard.press('KeyC');
  await expect(sheet.getByRole('listitem', { name: 'STR 12' })).toBeVisible();
  await expect(sheet).toContainText('Unspent 5');
  await sheet.getByRole('button', { name: 'Increase STR' }).click();
  await expect(sheet.getByRole('listitem', { name: 'STR 13' })).toBeVisible();
  await expect(sheet).toContainText('+1 pending');
  await expect(sheet).toContainText('Unspent 4');
  await page.keyboard.down('KeyW');
  const pendingStart = await probe(page);
  await waitForTicks(page, 8);
  const pendingHeld = await probe(page);
  expect(Math.hypot(pendingHeld.x - pendingStart.x, pendingHeld.y - pendingStart.y)).toBe(0);
  await page.keyboard.up('KeyW');
  await sheet.getByRole('button', { name: 'Confirm' }).click();
  await expect(sheet.getByRole('listitem', { name: 'STR 13' })).toBeVisible();
  await expect(sheet).not.toContainText('pending');
  await expect(sheet.getByRole('button', { name: 'Decrease STR' })).toBeDisabled();

  await page.getByRole('button', { name: 'Save now' }).click();
  await expect(page.getByText('Saved', { exact: true })).toBeVisible();
  await page.reload();
  await expect(page.locator('.hud-kicker')).toHaveText('Level 2 · Classless');
  await expect(page.locator('.hp-value')).toHaveText('136/136');
  await expect(page.locator('.xp-value')).toHaveText('0/120');
  await page.keyboard.press('KeyC');
  await expect(page.getByRole('dialog', { name: 'Character sheet' })).toContainText('STR');
  await expect(page.getByRole('listitem', { name: 'STR 13' })).toBeVisible();
});

async function probe(page: Page): Promise<Probe> {
  return page.evaluate(() => {
    const value = (window as unknown as { __journey?: Probe }).__journey;
    if (!value) throw new Error('sim probe is not published');
    return value;
  });
}

async function waitForTicks(page: Page, count: number): Promise<void> {
  const start = (await probe(page)).tick;
  await expect.poll(async () => (await probe(page)).tick).toBeGreaterThanOrEqual(start + count);
}

async function overlaps(
  first: ReturnType<Page['locator']>,
  second: ReturnType<Page['locator']>,
): Promise<boolean> {
  const a = await first.boundingBox();
  const b = await second.boundingBox();
  if (!a || !b) return true;
  return a.x < b.x + b.width && a.x + a.width > b.x && a.y < b.y + b.height && a.y + a.height > b.y;
}
