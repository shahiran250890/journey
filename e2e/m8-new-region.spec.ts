import { expect, test, type Page } from '@playwright/test';
import { debugButton, readSlot, start } from './m5.helpers.ts';
import { probe6, step6 } from './m6.helpers.ts';

async function holdSim(page: Page, hold: boolean): Promise<void> {
  await page.evaluate((value) => {
    const hold = (window as unknown as { __journeyHoldSim?: (hold: boolean) => void })
      .__journeyHoldSim;
    if (typeof hold !== 'function') throw new Error('__journeyHoldSim is not published');
    hold(value);
  }, hold);
}

/** Walks with a fixed move vector (stepping the held sim) until the zone changes. */
async function walkUntilZone(
  page: Page,
  x: number,
  y: number,
  from: string,
  to: string,
): Promise<void> {
  for (let i = 0; i < 400; i += 1) {
    const state = await step6(page, x, y, 4);
    if (state.zoneId !== from) {
      expect(state.zoneId).toBe(to);
      return;
    }
  }
  throw new Error(`did not walk from ${from} to ${to}`);
}

test('M8: town east gate and overworld East Road both lead to the Wilds and back', async ({
  page,
}) => {
  await start(page);
  await holdSim(page, true);

  // Town: from the respawn, north to the east road, then east through the gate.
  await debugButton(page, 'Town');
  await expect.poll(async () => (await step6(page)).zoneId).toBe('town');
  for (let i = 0; i < 30 && (await probe6(page)).y > 5.6; i += 1) await step6(page, 0, -1, 4);
  await walkUntilZone(page, 1, 0, 'town', 'wilds');
  expect((await probe6(page)).x).toBeLessThan(6);
  await expect(page.locator('#caption')).toContainText('The Wilds');
  // Back west through the west gate into town.
  await walkUntilZone(page, -1, 0, 'wilds', 'town');

  // Overworld: to the East Road gate.
  await debugButton(page, 'Overworld');
  await expect.poll(async () => (await step6(page)).zoneId).toBe('overworld');
  // Stand on the East Road just west of the gate, then walk east through it.
  await teleportHere(page, 42.5, 15.5);
  await walkUntilZone(page, 1, 0, 'overworld', 'wilds');
  // The Wilds south gate arrives at from-overworld, on the south road.
  expect((await probe6(page)).y).toBeGreaterThan(27);
  await walkUntilZone(page, 0, 1, 'wilds', 'overworld');
});

async function teleportHere(page: Page, x: number, y: number): Promise<void> {
  const panel = page.getByRole('region', { name: 'Developer debug panel' });
  await panel.getByLabel('Teleport X').fill(String(x));
  await panel.getByLabel('Teleport Y').fill(String(y));
  await panel.getByRole('button', { name: 'Go', exact: true }).click();
  await step6(page);
}

test('M8: a character saved in the Wilds loads back in the Wilds', async ({ page }) => {
  await start(page);
  await debugButton(page, 'The Wilds');
  await expect.poll(async () => (await step6(page)).zoneId).toBe('wilds');
  await debugButton(page, 'Save now');
  await expect.poll(async () => (await readSlot(page))?.data.zoneId).toBe('wilds');
  await page.reload();
  await start(page);
  await expect.poll(async () => (await step6(page)).zoneId).toBe('wilds');
});
