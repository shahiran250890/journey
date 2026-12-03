import { expect, test, type Locator, type Page } from '@playwright/test';

const GAMEPLAY_KEYS = [
  'Digit1',
  'Digit2',
  'Digit3',
  'KeyW',
  'KeyA',
  'KeyS',
  'KeyD',
  'KeyR',
] as const;

test('types gameplay keys into a debug field without moving or attacking', async ({ page }) => {
  await page.goto('/?debug=1');
  await expect(page.getByRole('region', { name: 'Developer debug panel' })).toBeVisible();
  await expect(page.locator('.hp-value')).toHaveText('120/120');
  const position = positionText(page);
  await expect(position).toHaveText(/\d+\.\d+, \d+\.\d+/);
  const before = (await position.textContent()) ?? '';

  const field = page.getByRole('textbox', { name: 'Player HP' });
  await field.click();
  await page.keyboard.press('Control+A');
  await page.keyboard.press('Backspace');
  for (const key of GAMEPLAY_KEYS) await page.keyboard.press(key);
  await page.keyboard.press('Space');

  await expect(field).toHaveValue('123wasdr ');
  await expect(position).toHaveText(before);
  await expect(page.locator('.hp-value')).toHaveText('120/120');
  await expect(page.getByRole('button', { name: '1 Melee' })).toHaveClass(/style-on/);
});

test('keeps the first keys typed into Teleport X on the same turn as focus', async ({ page }) => {
  await page.goto('/?debug=1');
  await expect(page.getByRole('region', { name: 'Developer debug panel' })).toBeVisible();
  const field = page.getByRole('textbox', { name: 'Teleport X' });
  await field.click();
  await page.keyboard.type('12.5', { delay: 0 });
  await expect(field).toHaveValue(/1/);
  await expect(field).toHaveValue(/2/);
  await expect(field).toHaveValue(/\./);
  await expect(field).toHaveValue(/5/);
});

test('keeps F7 F8 F9 for an open debug panel, and R respawns from the death screen', async ({
  page,
}) => {
  test.setTimeout(60_000);
  await page.addInitScript(() => {
    (window as unknown as { __journeyProbe?: boolean }).__journeyProbe = true;
  });
  await page.goto('/');
  await expect(page.locator('.hp-value')).toHaveText('120/120');
  await expect.poll(() => simTick(page)).toBeGreaterThanOrEqual(0);
  await page.locator('canvas').click();

  // Phaser clears JustDown on keyup, so a tap that starts and ends between frames never lands.
  for (const key of ['F7', 'F8', 'F9'] as const) {
    await page.keyboard.down(key);
    await waitForTicks(page, 3);
    await expect(page.locator('.hud-cooldowns')).not.toContainText('God mode');
    await page.keyboard.up(key);
  }

  await page.keyboard.press('Backquote');
  await expect(page.getByRole('region', { name: 'Developer debug panel' })).toBeVisible();
  await page.locator('canvas').click();
  await page.keyboard.down('F7');
  await expect(page.locator('.hud-cooldowns')).toContainText('God mode');
  await page.keyboard.up('F7');

  const field = page.getByRole('textbox', { name: 'Player HP' });
  await field.click();
  await page.keyboard.press('Control+A');
  await page.keyboard.press('Backspace');
  await page.keyboard.press('Digit0');
  await page.getByRole('button', { name: 'Set', exact: true }).click();
  await expect(page.getByRole('dialog', { name: 'You died' })).toBeVisible();
  await page.keyboard.press('Backquote');
  await expect(page.getByRole('region', { name: 'Developer debug panel' })).toBeHidden();
  await page.keyboard.down('KeyR');
  await expect(page.getByRole('dialog', { name: 'You died' })).toHaveCount(0);
  await page.keyboard.up('KeyR');
  await expect(page.locator('.hp-value')).toHaveText('120/120');
  await expect(page.locator('#caption')).toContainText('Starter town');
});

async function simTick(page: Page): Promise<number> {
  return page.evaluate(() => {
    const probe = (window as unknown as { __journey?: { tick: number } }).__journey;
    if (!probe) throw new Error('sim probe is not published');
    return probe.tick;
  });
}

async function waitForTicks(page: Page, count: number): Promise<void> {
  const start = await simTick(page);
  await expect.poll(() => simTick(page)).toBeGreaterThanOrEqual(start + count);
}

function positionText(page: Page): Locator {
  return page.locator('.debug-stats div').filter({ hasText: 'Position' }).locator('dd');
}
