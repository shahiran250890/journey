import { expect, test, type Locator, type Page } from '@playwright/test';

test('levels up, allocates on the character sheet, and reloads the save', async ({ page }) => {
  await page.goto('/?debug=1');
  await expect(page.locator('.hp-value')).toHaveText('120/120');
  await expect(page.locator('.hud-kicker')).toHaveText('Level 1 · Classless');
  await expect(page.locator('.xp-value')).toHaveText('0/100');
  const position = positionText(page);
  const before = (await position.textContent()) ?? '';

  await page.locator('canvas').click();
  await page.keyboard.press('KeyC');
  const sheet = page.getByRole('dialog', { name: 'Character sheet' });
  await expect(sheet).toBeVisible();
  await expect(sheet.getByRole('listitem', { name: 'STR 10' })).toBeVisible();
  await page.keyboard.down('KeyW');
  await page.waitForTimeout(400);
  await page.keyboard.up('KeyW');
  await expect(position).toHaveText(before);
  await page.keyboard.press('Escape');
  await expect(sheet).toHaveCount(0);

  await page.keyboard.down('KeyW');
  await page.waitForTimeout(400);
  await page.keyboard.up('KeyW');
  await expect(position).not.toHaveText(before);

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
  const held = (await position.textContent()) ?? '';
  await page.keyboard.down('KeyW');
  await page.waitForTimeout(300);
  await page.keyboard.up('KeyW');
  await expect(position).toHaveText(held);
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

function positionText(page: Page): Locator {
  return page.locator('.debug-stats div').filter({ hasText: 'Position' }).locator('dd');
}
