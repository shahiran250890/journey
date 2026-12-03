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
  await page.goto('/');
  await expect(page.locator('.hp-value')).toHaveText('120/120');
  await page.locator('canvas').click();
  await page.keyboard.press('F7');
  await page.keyboard.press('F8');
  await page.keyboard.press('F9');
  await expect(page.locator('.hud-cooldowns')).not.toContainText('God mode');

  await page.keyboard.press('Backquote');
  await expect(page.getByRole('region', { name: 'Developer debug panel' })).toBeVisible();
  await page.locator('canvas').click();
  await page.keyboard.press('F7');
  await expect(page.locator('.hud-cooldowns')).toContainText('God mode');

  const field = page.getByRole('textbox', { name: 'Player HP' });
  await field.click();
  await page.keyboard.press('Control+A');
  await page.keyboard.press('Backspace');
  await page.keyboard.press('Digit0');
  await page.getByRole('button', { name: 'Set', exact: true }).click();
  await expect(page.getByRole('dialog', { name: 'You died' })).toBeVisible();
  await page.keyboard.press('Backquote');
  await expect(page.getByRole('region', { name: 'Developer debug panel' })).toBeHidden();
  await page.keyboard.press('KeyR');
  await expect(page.getByRole('dialog', { name: 'You died' })).toHaveCount(0);
  await expect(page.locator('.hp-value')).toHaveText('120/120');
  await expect(page.locator('#caption')).toContainText('Starter town');
});

function positionText(page: Page): Locator {
  return page.locator('.debug-stats div').filter({ hasText: 'Position' }).locator('dd');
}
