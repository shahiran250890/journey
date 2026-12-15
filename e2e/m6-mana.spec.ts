import { expect, test } from '@playwright/test';
import { debugButton, gameReady, readSlot, start } from './m5.helpers.ts';
import { castWithKey, castWithKeyHeld, holdSim, probe6, setClass, step6 } from './m6.helpers.ts';

// Mana from INT (M6 QA): a HUD bar, skill costs, a refusal with a clear
// notice, a debug refill, and saved mana and cooldowns.
test.describe.configure({ timeout: 90_000 });

test('the mana bar drains on a skill, refuses a skill it cannot pay for, and refills', async ({
  page,
}) => {
  await start(page);
  const meter = page.getByRole('meter', { name: 'Mana' });
  await expect(meter).toBeVisible();
  // Level 1, INT 10: 20 + 2 per INT.
  await expect.poll(async () => (await probe6(page)).maxMana).toBe(40);
  await expect(meter).toHaveAttribute('aria-valuenow', '40');

  // Classless basic attacks stay free.
  for (let index = 0; index < 3; index += 1) {
    await page.keyboard.press('Digit3');
    await step6(page, 0, 0, 4);
  }
  expect((await probe6(page)).mana).toBe(40);

  await setClass(page, 'mage', 'legendary');
  // Hold the sim from here: frames still read keys, but only the test's own
  // steps tick, so mana cannot regen between reading the full bar, the cast
  // and the check on a slow runner.
  await holdSim(page, true);
  const full = await probe6(page);
  const bar = page.getByRole('region', { name: 'Class skills' });
  await expect(bar.getByRole('button', { name: /^R Meteor .*40 mana$/ })).toBeVisible();
  const cast = await castWithKeyHeld(page, 'KeyR', 'meteor');
  await holdSim(page, false);
  expect(cast.mana).toBeLessThan(full.mana - 39);
  await expect
    .poll(async () => Number(await meter.getAttribute('aria-valuenow')))
    .toBeLessThan(full.maxMana);

  // Fireball costs 14: the bar has less, so Q is refused with a notice.
  expect(cast.mana).toBeLessThan(14);
  await expect(bar.getByRole('button', { name: /^Q Fireball No mana/ })).toBeVisible();
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  await page.keyboard.down('KeyQ');
  await expect.poll(async () => (await probe6(page)).skillRefused?.skillId ?? '').toBe('fireball');
  await page.keyboard.up('KeyQ');
  await expect(
    page.locator('.loot-toasts').getByText(/^Not enough mana: Fireball needs 14 \(you have \d+\)$/),
  ).toBeVisible();
  const refused = await probe6(page);
  expect(refused.lastSkill?.skillId).toBe('meteor');
  expect(refused.skillRefused?.skillId).toBe('fireball');

  await debugButton(page, 'Refill mana');
  await expect.poll(async () => (await probe6(page)).mana).toBe(full.maxMana);
  await castWithKey(page, 'KeyQ', 'fireball');
});

test('cooldowns survive death and a reload, and mana is saved', async ({ page }) => {
  await start(page);
  await setClass(page, 'mage', 'legendary');
  const cast = await castWithKey(page, 'KeyR', 'meteor');
  const readyAt = cast.skillReadyAt.meteor ?? 0;
  expect(readyAt).toBeGreaterThan(cast.tick);

  // Death and respawn keep the cooldown and refill mana.
  await page.getByRole('textbox', { name: 'Player HP' }).fill('0');
  await page.getByRole('button', { name: 'Set', exact: true }).click();
  await expect(page.getByRole('dialog', { name: 'You died' })).toBeVisible();
  await page.getByRole('button', { name: 'Respawn' }).click();
  await expect.poll(async () => (await probe6(page)).alive).toBe(true);
  const revived = await probe6(page);
  expect(revived.skillReadyAt.meteor).toBe(readyAt);
  expect(revived.mana).toBe(revived.maxMana);

  // Spend some mana, save, reload: both come back.
  await castWithKey(page, 'KeyQ', 'fireball');
  await debugButton(page, 'Save now');
  await expect
    .poll(async () => {
      const data = (await readSlot(page))?.data as
        { skillCooldowns?: Record<string, number>; mana?: number } | undefined;
      return (data?.skillCooldowns?.meteor ?? 0) > 0 && (data?.mana ?? 999) < revived.maxMana;
    })
    .toBe(true);
  const saved = (await readSlot(page))?.data as {
    skillCooldowns: Record<string, number>;
    mana: number;
  };
  await page.reload();
  await gameReady(page);
  await expect.poll(async () => (await probe6(page)).characterClass?.id).toBe('mage');
  const loaded = await probe6(page);
  const left = (loaded.skillReadyAt.meteor ?? 0) - loaded.tick;
  expect(left).toBeGreaterThan(0);
  expect(left).toBeLessThanOrEqual(saved.skillCooldowns.meteor ?? 0);
  expect(loaded.mana).toBeGreaterThanOrEqual(Math.floor(saved.mana));
  expect(loaded.mana).toBeLessThan(loaded.maxMana);
  // Still cooling down: R does nothing.
  await page.keyboard.press('KeyR');
  await step6(page);
  expect((await probe6(page)).lastSkill?.skillId ?? null).not.toBe('meteor');
});

test('the skill bar never covers the talk prompt, the caption, or the quest tracker', async ({
  page,
}) => {
  await start(page);
  await setClass(page, 'warrior', 'common');
  const bar = page.getByRole('region', { name: 'Class skills' });
  await expect(bar).toBeVisible();
  const prompt = page.getByRole('status').filter({ hasText: 'Press E to talk' });
  await expect(prompt).toBeVisible();
  const overlaps = async (other: ReturnType<typeof page.locator>) => {
    const a = await bar.boundingBox();
    const b = await other.boundingBox();
    if (!a || !b) return false;
    return (
      a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height
    );
  };
  expect(await overlaps(prompt)).toBe(false);
  expect(await overlaps(page.locator('#caption'))).toBe(false);
  const tracker = page.locator('.quest-tracker');
  if (await tracker.isVisible()) expect(await overlaps(tracker)).toBe(false);
});
