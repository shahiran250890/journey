import { expect, test, type Page } from '@playwright/test';
import { TICK_TIMEOUT, probe, start, waitForTicks } from './m5.helpers.ts';
import { readFileSync } from 'node:fs';
import path from 'node:path';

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

  // A slow page must not run the 20 Hz sim in slow motion. Phaser's smoothed
  // frame delta is capped at 16.7 ms for the first 120 frames and drops any
  // frame over 200 ms, so a 3 fps page used to get about a tenth of real time
  // (the "sim nearly stopped" e2e stalls under CPU load).
  test('the sim keeps real time when frames are slow', async ({ page }) => {
    await start(page);
    const result = await page.evaluate(async () => {
      const read = () => (window as unknown as { __journey: { tick: number } }).__journey.tick;
      // Block the main thread for 250 ms at a time: frames 250 ms+ apart.
      const hog = window.setInterval(() => {
        const until = performance.now() + 250;
        while (performance.now() < until) {
          // busy
        }
      }, 0);
      const t0 = performance.now();
      const tick0 = read();
      await new Promise((resolve) => window.setTimeout(resolve, 4000));
      const result = { ms: performance.now() - t0, ticks: read() - tick0 };
      window.clearInterval(hog);
      return result;
    });
    // 20 ticks a second of wall time; allow half for the catch-up cap.
    expect(result.ticks).toBeGreaterThanOrEqual((result.ms / 1000) * 20 * 0.5);
  });

  // Why expectHeldMoves re-sends keydown: Phaser drops every held key when the
  // window blurs, and only the next auto-repeat (which a real keyboard sends
  // and Playwright does not) brings it back.
  test('a window blur drops a held key and the next key repeat resumes it', async ({ page }) => {
    await start(page);
    const origin = await probe(page);
    await page.keyboard.down('KeyS');
    await expect
      .poll(
        async () => {
          await page.keyboard.down('KeyS'); // auto-repeat until the blur
          const now = await probe(page);
          return Math.hypot(now.x - origin.x, now.y - origin.y);
        },
        { timeout: TICK_TIMEOUT },
      )
      .toBeGreaterThan(0.6);
    await page.evaluate(() => window.dispatchEvent(new Event('blur')));
    const dropped = await probe(page);
    await waitForTicks(page, dropped.tick, 10);
    const later = await probe(page);
    // Every frame after the blur sends a zero move before it ticks, so the
    // player does not move at all, while the sim really ran 10 ticks.
    expect(later.tick).toBeGreaterThanOrEqual(dropped.tick + 10);
    expect(Math.hypot(later.x - dropped.x, later.y - dropped.y)).toBe(0);
    await page.keyboard.down('KeyS'); // the OS auto-repeat
    await expect
      .poll(
        async () => {
          const now = await probe(page);
          return Math.hypot(now.x - later.x, now.y - later.y);
        },
        { timeout: TICK_TIMEOUT },
      )
      .toBeGreaterThan(0.45);
    await page.keyboard.up('KeyS');
  });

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

/** First unblocked path tile due north of the slime camp, in tile space.
 * The player has walked out when their y is inside that tile (y < tile + 1). */
function slimeNorthExit(): { exitY: number; mouthY: number } {
  const root = path.join(process.cwd(), 'content/maps');
  const map = JSON.parse(readFileSync(path.join(root, 'overworld.tmj'), 'utf8')) as {
    width: number;
    tilesets: { firstgid: number }[];
    layers: { name: string; type: string; data?: number[] }[];
  };
  const tileset = JSON.parse(readFileSync(path.join(root, 'journey-iso.tsj'), 'utf8')) as {
    tiles: { id: number; image: string }[];
  };
  const firstgid = map.tilesets[0]?.firstgid ?? 1;
  const idOf = (file: string) => {
    const tile = tileset.tiles.find((entry) => entry.image.endsWith(file));
    if (!tile) throw new Error(`tileset is missing ${file}`);
    return firstgid + tile.id;
  };
  const pathGid = idOf('path.png');
  const spawnGid = idOf('spawn-mark.png');
  const ground = map.layers.find((layer) => layer.name === 'ground' && layer.data)?.data;
  const collision = map.layers.find(
    (layer) => layer.name === 'collision' && layer.type === 'tilelayer' && layer.data,
  )?.data;
  if (!ground || !collision) throw new Error('overworld is missing ground or collision');
  const width = map.width;
  // The test teleports into this pack; use its floor tiles, not another camp's.
  const startX = 18;
  const startY = 23;
  const campXs: number[] = [];
  const campYs: number[] = [];
  for (let index = 0; index < ground.length; index += 1) {
    if (ground[index] !== spawnGid || collision[index] !== 0) continue;
    const x = index % width;
    const y = Math.floor(index / width);
    if (Math.abs(x - startX) <= 4 && Math.abs(y - startY) <= 4) {
      campXs.push(x);
      campYs.push(y);
    }
  }
  if (campYs.length === 0) throw new Error('slime camp floor not found');
  const column = Math.round(campXs.reduce((sum, x) => sum + x, 0) / campXs.length);
  const campTop = Math.min(...campYs);
  for (let y = campTop; y >= 0; y -= 1) {
    const index = y * width + column;
    if (collision[index] === 0 && ground[index] === pathGid) {
      // exitY: first moment the player is on the road. mouthY: three tiles
      // north of the pack, past the old 1-tile gap, used for the W-only walk.
      return { exitY: y + 1, mouthY: campTop - 3 };
    }
  }
  throw new Error(`no path tile due north of the slime camp on column ${column}`);
}

function moveFromKeys(keys: string[]): { x: number; y: number } {
  let x = 0;
  let y = 0;
  if (keys.includes('KeyW')) {
    x -= 1;
    y -= 1;
  }
  if (keys.includes('KeyS')) {
    x += 1;
    y += 1;
  }
  if (keys.includes('KeyA')) {
    x -= 1;
    y += 1;
  }
  if (keys.includes('KeyD')) {
    x += 1;
    y -= 1;
  }
  return { x, y };
}

/** Hold keys after blurring debug fields. If y or ticks stall, release and
 * re-hold, then step the sim from the debug probe. CI has frozen Phaser's
 * loop mid-walk (tick 44 across a 30s wait) even with forceSetTimeOut. */
async function walkNorthUntil(
  page: Page,
  keys: string[],
  yMax: number,
  timeoutMs: number,
): Promise<Probe> {
  const hold = async () => {
    for (const key of keys) await page.keyboard.up(key);
    await page.locator('canvas').click({ position: { x: 640, y: 200 } });
    await page.evaluate(() => window.focus());
    for (const key of keys) await page.keyboard.down(key);
  };
  await hold();
  const direction = moveFromKeys(keys);
  try {
    await expect
      .poll(
        async () => {
          // Do not click the canvas here: a mid-walk click hung CI after a
          // single 5-tick advance (16.7, tick 49). Step from the probe only.
          await page.evaluate(
            ({ x, y, steps }) => {
              const advance = (
                window as unknown as {
                  __journeyAdvance?: (x: number, y: number, steps?: number) => void;
                }
              ).__journeyAdvance;
              if (typeof advance !== 'function') {
                throw new Error('__journeyAdvance is not published');
              }
              advance(x, y, steps);
            },
            { x: direction.x, y: direction.y, steps: 5 },
          );
          const now = await probe(page);
          return now.y < yMax ? true : `${now.x.toFixed(3)},${now.y.toFixed(3)} tick ${now.tick}`;
        },
        { timeout: timeoutMs },
      )
      .toBe(true);
  } finally {
    for (const key of keys) await page.keyboard.up(key);
  }
  return probe(page);
}

test('walks out of the slime camp through its widened north exit', async ({ page }) => {
  // Two walks of up to 30s plus teleport setup. CI on 32d6abc stopped at
  // y=19.14 in a clear corridor after 20s, so this budget is generous but bounded.
  test.setTimeout(90_000);
  const { exitY, mouthY } = slimeNorthExit();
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
  const end = await walkNorthUntil(page, ['KeyW', 'KeyD'], exitY, 30_000);
  expect(end.x).toBeGreaterThan(15);
  expect(end.x).toBeLessThan(22);
  expect(end.y).toBeLessThan(exitY);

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
  // Past the camp mouth, not all the way to the road.
  await walkNorthUntil(page, ['KeyW'], mouthY, 30_000);
});

/**
 * Holds a key until the sim has run enough ticks to move the player. Counted
 * in ticks, not seconds, so a starved frame loop only makes it slower.
 *
 * A real keyboard auto-repeats a held key (a keydown with `repeat: true`
 * every ~30 ms) and Playwright does not, so `keyboard.down` alone is a single
 * event. Phaser drops every held key when the window loses focus
 * (KeyboardPlugin resetKeys on the BLUR event) and only the next repeat
 * brings it back. The poll therefore re-sends the keydown on each pass, which
 * is what the OS does. It does not hide a game bug: a key that the game
 * ignores (a focused field, an open panel) is ignored on every repeat too.
 */
async function expectHeldMoves(page: Page, key: string): Promise<void> {
  // Read the start before the key goes down: by the time a probe after it
  // returns, a slow frame may already have walked the player most of the way
  // to the nearest blocker (about 0.4 tiles from the town spawn).
  const origin = await probe(page);
  await page.keyboard.down(key);
  await expect
    .poll(
      async () => {
        await page.keyboard.down(key); // auto-repeat
        const now = await probe(page);
        return Math.hypot(now.x - origin.x, now.y - origin.y);
      },
      { timeout: TICK_TIMEOUT },
    )
    .toBeGreaterThan(0.2);
  // Two ticks of movement at 0.15 tiles: the sim really ran, not just a frame.
  await waitForTicks(page, origin.tick, 2);
  await page.keyboard.up(key);
}

/** Holds a key for at least 8 sim ticks and checks the player did not move. */
async function expectHeldStill(page: Page, key: string): Promise<void> {
  await page.keyboard.down(key);
  const origin = await probe(page);
  await waitForTicks(page, origin.tick, 8);
  const now = await probe(page);
  await page.keyboard.up(key);
  expect(Math.hypot(now.x - origin.x, now.y - origin.y)).toBe(0);
}
