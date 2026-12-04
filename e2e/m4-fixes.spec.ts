import { expect, test, type Page } from '@playwright/test';

interface Probe {
  tick: number;
  x: number;
  y: number;
  bag: { instanceId: string; name: string; rarity: string; slot: string }[];
}

test.describe('stuck-input fixes', () => {
  for (const name of ['Drop rate multiplier', 'Teleport X', 'Player HP']) {
    test(`a canvas click releases the ${name} field so WASD moves again`, async ({ page }) => {
      await start(page);
      const field = page.getByRole('textbox', { name });
      await field.click();
      await expect(field).toBeFocused();
      await expectHeldStill(page, 'KeyW');

      await page.locator('canvas').click({ position: { x: 640, y: 200 } });
      await expect(field).not.toBeFocused();
      await expectHeldMoves(page, 'KeyW');
    });
  }

  for (const name of ['Drop rate multiplier', 'Teleport Y', 'XP amount', 'Level']) {
    test(`Esc releases the ${name} field so WASD moves again`, async ({ page }) => {
      await start(page);
      const field = page.getByRole('textbox', { name, exact: true });
      await field.click();
      await expectHeldStill(page, 'KeyS');
      await page.keyboard.press('Escape');
      await expect(field).not.toBeFocused();
      await expectHeldMoves(page, 'KeyS');
    });
  }

  test('clamps a 1001 drop rate to 1000 and shows the bound, with no page error', async ({
    page,
  }) => {
    const errors: string[] = [];
    page.on('pageerror', (error) => errors.push(error.message));
    page.on('console', (message) => {
      if (message.type() === 'error') errors.push(message.text());
    });
    await start(page);
    await expect(page.getByText('Drop rate multiplier (0 to 1000)')).toBeVisible();
    const field = page.getByRole('textbox', { name: 'Drop rate multiplier' });
    await field.fill('1001');
    await page.getByRole('button', { name: 'Set drop rate' }).click();
    await expect(page.getByTestId('drop-rate-note')).toHaveText(
      'Drop rate x1000 (clamped, allowed 0 to 1000)',
    );
    await expect(field).toHaveValue('1000');
    await field.fill('lots');
    await page.getByRole('button', { name: 'Set drop rate' }).click();
    await expect(page.getByTestId('drop-rate-note')).toContainText('must be a number');
    await expectHeldMoves(page, 'KeyW');
    expect(errors).toEqual([]);
  });

  test('Enter submits a debug field and hands keys back to the game', async ({ page }) => {
    await start(page);
    const field = page.getByRole('textbox', { name: 'Drop rate multiplier' });
    await field.click();
    await page.keyboard.press('Control+A');
    await page.keyboard.type('2');
    await page.keyboard.press('Enter');
    await expect(field).not.toBeFocused();
    await expectHeldMoves(page, 'KeyW');

    await page.getByRole('button', { name: 'Kill all' }).click();
    await expect(page.getByRole('button', { name: 'Kill all' })).not.toBeFocused();
    await expectHeldMoves(page, 'KeyS');
  });

  test('an open bag blocks WASD after a drop confirm is cancelled, until it closes', async ({
    page,
  }) => {
    test.setTimeout(60_000);
    await start(page);
    await page.locator('select[aria-label="Item rarity"]').selectOption('epic');
    await page.locator('select[aria-label="Spawn slot"]').selectOption('weapon');
    await page.getByRole('button', { name: 'Spawn at player' }).click();
    let name = '';
    await expect
      .poll(async () => {
        const item = (await probe(page)).bag.find((entry) => entry.rarity === 'epic');
        name = item?.name ?? '';
        return name;
      })
      .not.toBe('');

    await page.locator('canvas').click({ position: { x: 640, y: 200 } });
    await page.keyboard.press('KeyI');
    const inventory = page.getByRole('dialog', { name: 'Inventory' });
    await expect(inventory).toBeVisible();
    await inventory.getByRole('listitem', { name: new RegExp(name, 'i') }).click();
    await inventory.getByRole('button', { name: 'Drop', exact: true }).click();
    const confirm = page.getByRole('alertdialog', { name: 'Confirm drop' });
    await expect(confirm).toBeVisible();
    await confirm.getByRole('button', { name: 'Cancel' }).click();
    await expect(confirm).toHaveCount(0);
    await expect(inventory).toBeVisible();
    await expectHeldStill(page, 'KeyW');

    // Esc closes the bag; the game takes keys again.
    await page.keyboard.press('Escape');
    await expect(inventory).toHaveCount(0);
    await expectHeldMoves(page, 'KeyW');
  });

  test('one Esc with the sheet and the bag open closes only the top one', async ({ page }) => {
    await start(page);
    await page.locator('canvas').click({ position: { x: 640, y: 200 } });
    await page.keyboard.press('KeyC');
    await page.keyboard.press('KeyI');
    const sheet = page.getByRole('dialog', { name: 'Character sheet' });
    const inventory = page.getByRole('dialog', { name: 'Inventory' });
    await expect(sheet).toBeVisible();
    await expect(inventory).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(inventory).toHaveCount(0);
    await expect(sheet).toBeVisible();
    await expectHeldStill(page, 'KeyW');
    await page.keyboard.press('Escape');
    await expect(sheet).toHaveCount(0);
    await expectHeldMoves(page, 'KeyW');
  });
});

/** Hold keys after a canvas click so debug fields cannot steal WASD.
 * If y stalls, click the canvas again and re-press the keys. */
async function walkNorthUntil(
  page: Page,
  keys: string[],
  yMax: number,
  timeoutMs: number,
): Promise<Probe> {
  await page.locator('canvas').click({ position: { x: 640, y: 200 } });
  for (const key of keys) await page.keyboard.down(key);
  let lastY = (await probe(page)).y;
  let stalled = 0;
  try {
    await expect
      .poll(
        async () => {
          const now = await probe(page);
          if (now.y >= lastY - 0.02) {
            stalled += 1;
            if (stalled >= 4) {
              await page.locator('canvas').click({ position: { x: 640, y: 200 } });
              for (const key of keys) await page.keyboard.down(key);
              stalled = 0;
            }
          } else {
            stalled = 0;
          }
          lastY = now.y;
          return now.y < yMax ? now.y : `${now.x.toFixed(3)},${now.y.toFixed(3)}`;
        },
        { timeout: timeoutMs },
      )
      .toBeLessThan(yMax);
  } finally {
    for (const key of keys) await page.keyboard.up(key);
  }
  return probe(page);
}

test('walks out of the slime camp through its widened north exit', async ({ page }) => {
  test.setTimeout(60_000);
  await start(page);
  await page.getByRole('button', { name: 'Overworld', exact: true }).click();
  await expect(page.locator('#caption')).toContainText('Overworld');
  // The box mirrors sim state a tick later, so click and wait for the HUD.
  await page.getByRole('checkbox', { name: 'God mode' }).click();
  await expect(page.locator('.hud-cooldowns')).toContainText('God mode');
  await page.getByRole('textbox', { name: 'Teleport X' }).fill('18.5');
  await page.getByRole('textbox', { name: 'Teleport Y' }).fill('23');
  await page.getByRole('button', { name: 'Go', exact: true }).click();
  await expect
    .poll(async () => {
      const now = await probe(page);
      return Math.hypot(now.x - 18.5, now.y - 23);
    })
    .toBeLessThan(0.3);
  await page.getByRole('button', { name: 'Kill all' }).click();
  if (process.env.JOURNEY_SHOT) {
    await page.getByRole('checkbox', { name: 'Show collision' }).click();
    await page.keyboard.press('Backquote');
    await page.waitForFunction(() => document.querySelector('.debug-panel') === null);
    await page.screenshot({ path: process.env.JOURNEY_SHOT });
    await page.keyboard.press('Backquote');
  }

  // W+D is straight up the map's y axis, through the camp's north exit.
  const end = await walkNorthUntil(page, ['KeyW', 'KeyD'], 15.5, 20_000);
  expect(end.x).toBeGreaterThan(15);
  expect(end.x).toBeLessThan(22);

  // W alone (up-left on screen) used to grind at the gap mouth.
  await page.getByRole('textbox', { name: 'Teleport X' }).fill('18.5');
  await page.getByRole('textbox', { name: 'Teleport Y' }).fill('23');
  await page.getByRole('button', { name: 'Go', exact: true }).click();
  await expect
    .poll(async () => {
      const now = await probe(page);
      return Math.hypot(now.x - 18.5, now.y - 23);
    })
    .toBeLessThan(0.3);
  await walkNorthUntil(page, ['KeyW'], 18, 20_000);
});

async function start(page: Page): Promise<void> {
  await page.goto('/?debug=1');
  await expect(page.getByRole('region', { name: 'Developer debug panel' })).toBeVisible();
  await expect(page.locator('.hp-value')).toHaveText('120/120');
  await expect.poll(() => probe(page)).toMatchObject({ tick: expect.any(Number) });
}

async function probe(page: Page): Promise<Probe> {
  return page.evaluate(() => {
    const value = (window as unknown as { __journey?: Probe }).__journey;
    if (!value) throw new Error('sim probe is not published');
    return value;
  });
}

/** Holds a key until the sim moves the player. */
async function expectHeldMoves(page: Page, key: string): Promise<void> {
  await page.keyboard.down(key);
  const origin = await probe(page);
  await expect
    .poll(async () => {
      const now = await probe(page);
      return Math.hypot(now.x - origin.x, now.y - origin.y);
    })
    .toBeGreaterThan(0.2);
  await page.keyboard.up(key);
}

/** Holds a key for at least 8 sim ticks and checks the player did not move. */
async function expectHeldStill(page: Page, key: string): Promise<void> {
  await page.keyboard.down(key);
  const origin = await probe(page);
  await expect.poll(async () => (await probe(page)).tick).toBeGreaterThanOrEqual(origin.tick + 8);
  const now = await probe(page);
  await page.keyboard.up(key);
  expect(Math.hypot(now.x - origin.x, now.y - origin.y)).toBe(0);
}
