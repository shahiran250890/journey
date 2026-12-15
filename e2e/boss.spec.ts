import { expect, test, type Page } from '@playwright/test';
import {
  QUEST,
  accept,
  debugButton,
  probe,
  questStatus,
  start,
  step,
  talk,
  turnIn,
  goTown,
} from './m5.helpers.ts';

async function enterBossRoom(page: Page): Promise<void> {
  await page.getByRole('checkbox', { name: 'God mode' }).click();
  await expect(page.locator('.hud-cooldowns')).toContainText('God mode');
  await debugButton(page, 'Boss room');
  await expect.poll(async () => (await step(page)).zoneId).toBe('dungeon');
  await expect(page.locator('#caption')).toContainText("Warden's Hall");
}

/** Walks north toward the boss in short steps until it wakes. */
async function wakeBoss(page: Page): Promise<void> {
  await expect
    .poll(async () => (await step(page, 0, -1, 4)).boss?.engaged ?? false, { timeout: 20_000 })
    .toBe(true);
}

test('enters the dungeon, sees a telegraphed attack and phase two, and kills the boss', async ({
  page,
}) => {
  await start(page);
  await talk(page);
  await accept(page, 'The Warden Below', QUEST.boss);
  await page.keyboard.press('Escape');

  await enterBossRoom(page);
  await wakeBoss(page);
  const bar = page.getByRole('region', { name: 'Boss' });
  await expect(bar).toContainText('Cave Warden · Phase 1');

  // Standing still, the boss winds up a telegraphed attack on the floor.
  // Read the mark from the same probe that saw it: a telegraph lasts about a
  // second, which a slow runner could outlive between two reads.
  let attack = '';
  await expect
    .poll(
      async () => {
        attack = (await step(page)).telegraphs[0]?.attack ?? '';
        return attack;
      },
      { timeout: 20_000 },
    )
    .not.toBe('');
  expect(['cleave', 'slam', 'spikes', 'charge', 'volley']).toContain(attack);

  // Half HP switches it to phase two.
  await page.getByRole('textbox', { name: 'Boss HP' }).fill('300');
  await debugButton(page, 'Set boss HP');
  await expect.poll(async () => (await step(page)).boss?.phase).toBe(2);
  await expect(bar).toContainText('Phase 2');

  await debugButton(page, 'Kill boss');
  await expect.poll(async () => (await step(page)).boss?.alive).toBe(false);
  const after = await probe(page);
  expect(after.world).toEqual({ bossDefeated: true, bossKills: 1 });
  expect(after.notices.some((text) => text.includes('Cave Warden defeated!'))).toBe(true);
  // Its own loot table: two items, rare or better, on the floor.
  expect(after.ground).toHaveLength(2);
  for (const drop of after.ground) {
    expect(['rare', 'epic', 'legendary', 'mythical', 'unique']).toContain(drop.rarity);
  }
  await expect(bar).toBeHidden();
  expect(await questStatus(page, QUEST.boss)).toBe('ready');

  await goTown(page);
  const before = await probe(page);
  await talk(page);
  await turnIn(page, 'The Warden Below', QUEST.boss);
  await expect.poll(async () => (await step(page)).gold).toBe(before.gold + 150);
  const paid = await probe(page);
  expect(paid.bag.some((item) => item.slot === 'weapon' && item.rarity === 'epic')).toBe(true);
});

test('dying to the boss sends the player to town with nothing lost and resets the fight', async ({
  page,
}) => {
  await start(page);
  await debugButton(page, 'Boss room');
  await expect.poll(async () => (await step(page)).zoneId).toBe('dungeon');
  await wakeBoss(page);
  await page.getByRole('textbox', { name: 'Boss HP' }).fill('200');
  await debugButton(page, 'Set boss HP');
  await expect.poll(async () => (await step(page)).boss?.hp).toBe(200);
  await page.getByRole('textbox', { name: 'Player HP' }).fill('0');
  await page.getByRole('button', { name: 'Set', exact: true }).click();
  await expect(page.getByRole('dialog', { name: 'You died' })).toBeVisible();
  await page.getByRole('button', { name: 'Respawn' }).click();
  await expect.poll(async () => (await step(page)).zoneId).toBe('town');
  const back = await probe(page);
  expect(back.alive).toBe(true);
  // Leaving the zone resets the fight: full HP, phase 1, asleep, and no longer provoked.
  const reset = await step(page);
  expect(reset.boss?.hp).toBe(reset.boss?.maxHp);
  expect(reset.boss?.phase).toBe(1);
  expect(reset.boss?.engaged).toBe(false);
  expect(reset.boss?.provoked).toBe(false);
  // The Boss room teleport lands inside the 10-tile aggro, so it wakes again, at full HP.
  await debugButton(page, 'Boss room');
  await expect.poll(async () => (await step(page)).zoneId).toBe('dungeon');
  const fresh = await step(page);
  expect(fresh.boss?.hp).toBe(fresh.boss?.maxHp);
  expect(fresh.boss?.phase).toBe(1);
});
