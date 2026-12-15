import { newGameFromTitle, waitForBoot } from './m5.helpers.ts';
import { expect, test, type Page } from '@playwright/test';

interface BagItem {
  instanceId: string;
  name: string;
  rarity: string;
  slot: string;
}

interface Probe {
  tick: number;
  x: number;
  y: number;
  bag: BagItem[];
  equipment: { weapon: string | null };
  notices: string[];
}

test('picks up a spawned weapon and equips it', async ({ page }) => {
  test.setTimeout(60_000);
  await page.goto('/?debug=1');
  await waitForBoot(page);
  await expect.poll(() => probe(page)).toMatchObject({ tick: expect.any(Number), bag: [] });

  await page.locator('canvas').click();
  await page.locator('select[aria-label="Item rarity"]').selectOption('legendary');
  await page.locator('select[aria-label="Spawn slot"]').selectOption('weapon');
  await page.getByRole('button', { name: 'Spawn at player' }).click();

  let item: BagItem | undefined;
  await expect
    .poll(async () => {
      item = (await probe(page)).bag.find((entry) => entry.slot === 'weapon');
      return item?.rarity ?? '';
    })
    .toBe('legendary');
  expect(item?.name).toMatch(/Sword|Bow|Staff/);
  await expect(page.locator('.loot-toasts')).toContainText(/dropped|Picked up/i);

  await page.keyboard.press('KeyI');
  const inventory = page.getByRole('dialog', { name: 'Inventory' });
  await expect(inventory).toBeVisible();
  const card = inventory.getByRole('listitem', { name: new RegExp(item?.name ?? 'weapon', 'i') });
  await card.hover();
  const tooltip = inventory.getByRole('tooltip');
  await expect(tooltip).toBeVisible();
  await expect(tooltip).toContainText('Legendary');
  await expect(tooltip).toContainText(/STR \+|AGI \+|INT \+/);

  await page.keyboard.down('KeyW');
  const heldStart = await probe(page);
  await expect
    .poll(async () => (await probe(page)).tick)
    .toBeGreaterThanOrEqual(heldStart.tick + 8);
  const held = await probe(page);
  expect(Math.hypot(held.x - heldStart.x, held.y - heldStart.y)).toBe(0);
  await page.keyboard.up('KeyW');

  await card.click();
  await inventory.getByRole('button', { name: 'Equip' }).click();
  await expect.poll(async () => (await probe(page)).equipment.weapon).toBe(item?.instanceId ?? '');

  await page.keyboard.press('KeyC');
  const sheet = page.getByRole('dialog', { name: 'Character sheet' });
  await expect(sheet.getByRole('list', { name: 'Equipped gear' })).toContainText(item?.name ?? '');
  await expect(sheet).toContainText(/gear \+/);
});

test('does not publish the sim probe without ?debug=1', async ({ page }) => {
  await page.goto('/');
  await newGameFromTitle(page);
  await expect
    .poll(() =>
      page.evaluate(() => ({
        probe: Object.prototype.hasOwnProperty.call(window, '__journey'),
        hp: document.querySelector('.hp-value')?.textContent ?? '',
      })),
    )
    .toEqual({ probe: false, hp: '120/120' });
});

async function probe(page: Page): Promise<Probe> {
  return page.evaluate(() => {
    const value = (window as unknown as { __journey?: Probe }).__journey;
    if (!value) throw new Error('sim probe is not published');
    return value;
  });
}
