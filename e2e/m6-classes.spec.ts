import { expect, test, type Page } from '@playwright/test';
import { QUEST, debugButton, gameReady, readSlot, start, talk } from './m5.helpers.ts';
import {
  CLASS_QUEST,
  aimAt,
  bossOf,
  castWithKey,
  castWithKeyHeld,
  holdSim,
  probe6,
  setClass,
  step6,
} from './m6.helpers.ts';

// These flows walk several dialogs and a boss fight; at CI's low frame rate
// they can pass 30 s, so they get more time (the assertions keep their own timeouts).
test.describe.configure({ timeout: 90_000 });

// The Cave Warden's home tile in the Warden's Hall, and a margin inside its 11.5-tile leash.
const BOSS_HOME = { x: 10, y: 5 };
const LEASH_BACK_OFF_LIMIT = 10;

const giver = (page: Page) => page.getByRole('dialog', { name: 'Elder Maren' });
const questItem = (page: Page, title: string) => giver(page).getByRole('listitem', { name: title });

async function questIs(page: Page, id: string): Promise<string | undefined> {
  return (await step6(page)).quests.find((quest) => quest.id === id)?.status;
}

async function enterBossFight(page: Page): Promise<void> {
  await page.getByRole('checkbox', { name: 'God mode' }).click();
  await expect(page.locator('.hud-cooldowns')).toContainText('God mode');
  await debugButton(page, 'Boss room');
  await expect.poll(async () => (await step6(page)).zoneId).toBe('dungeon');
  await expect
    .poll(async () => (await step6(page, 0, -1, 4)).boss?.engaged ?? false, { timeout: 20_000 })
    .toBe(true);
  // Stand still until the boss walks (or charges) into melee range.
  await expect
    .poll(
      async () => {
        const now = await step6(page, 0, 0, 4);
        return now.boss ? Math.hypot(now.boss.x - now.x, now.boss.y - now.y) : 99;
      },
      { timeout: 20_000 },
    )
    .toBeLessThan(1.9);
}

/** Casts each skill on its key at the boss and checks the boss took damage. */
async function castAll(page: Page, casts: [string, string][]): Promise<void> {
  for (const [key, skillId] of casts) {
    // Mana is tested on its own: start each cast with a full bar.
    await debugButton(page, 'Refill mana');
    const before = await probe6(page);
    if (!before.boss) throw new Error('no boss');
    await aimAt(page, before.boss.x, before.boss.y);
    const cast = await castWithKey(page, key, skillId);
    expect(cast.skills.find((skill) => skill.id === skillId)?.cooldownLeft).toBeGreaterThan(0);
    // Pulses and delayed strikes land within ~40 ticks.
    await expect
      .poll(async () => (await step6(page, 0, 0, 4)).boss?.hp ?? 0, { timeout: 15_000 })
      .toBeLessThan(before.boss.hp);
  }
}

test('Path A: reaching the stat threshold offers a class and the choice is saved', async ({
  page,
}) => {
  await start(page);
  await page.getByRole('textbox', { name: 'Level' }).fill('20');
  await debugButton(page, 'Set level');
  await expect.poll(async () => (await step6(page)).level).toBe(20);
  // Level 20: 48 in every stat. Twelve points in STR reach Warrior's STR 60 + VIT 40.
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  await page.keyboard.press('KeyC');
  const sheet = page.getByRole('dialog', { name: 'Character sheet' });
  for (let point = 0; point < 12; point += 1) {
    await sheet.getByRole('button', { name: 'Increase STR' }).click();
  }
  await sheet.getByRole('button', { name: 'Confirm' }).click();
  const choice = page.getByRole('dialog', { name: 'Choose a class' });
  await expect(choice).toBeVisible();
  await expect(choice.getByRole('button', { name: 'Become Warrior' })).toBeVisible();
  await expect(choice.getByRole('button', { name: 'Become Archer' })).toHaveCount(0);
  await choice.getByRole('button', { name: 'Become Warrior' }).click();
  await expect.poll(async () => (await step6(page)).characterClass?.id).toBe('warrior');
  const classed = await probe6(page);
  // Path A rolls a rarity from the normal weights.
  expect(['common', 'uncommon', 'rare', 'epic', 'legendary', 'mythical', 'unique']).toContain(
    classed.characterClass?.rarity,
  );
  await expect(choice).toBeHidden();
  // The skill bar hides while a panel (here the character sheet) is open.
  await expect(page.getByRole('region', { name: 'Class skills' })).toBeHidden();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog', { name: 'Character sheet' })).toBeHidden();
  await expect(page.getByRole('region', { name: 'Class skills' })).toContainText('Cleave');
  await expect(page.getByRole('region', { name: 'Class skills' })).toContainText('Shield Bash');

  await debugButton(page, 'Save now');
  await expect
    .poll(async () => ((await readSlot(page))?.data.class as { id: string } | null)?.id)
    .toBe('warrior');
  await page.reload();
  await gameReady(page);
  await expect
    .poll(async () => (await probe6(page)).characterClass)
    .toEqual(classed.characterClass);
});

test('Path B and the one-time Class Change quest', async ({ page }) => {
  await start(page);
  await talk(page);
  await expect(questItem(page, 'The Calling')).toBeVisible();
  await expect(questItem(page, 'The Unbinding Stone')).toBeVisible();
  await questItem(page, 'The Calling').getByRole('button', { name: 'Accept' }).click();
  await expect.poll(() => questIs(page, CLASS_QUEST.calling)).toBe('active');
  await questItem(page, 'The Unbinding Stone').getByRole('button', { name: 'Accept' }).click();
  await expect.poll(() => questIs(page, CLASS_QUEST.unbinding)).toBe('active');
  await page.keyboard.press('Escape');

  // US-15: while classed, The Calling is classless only and never reaches READY.
  await setClass(page, 'warrior', 'common');
  await page.getByRole('button', { name: 'Complete The Calling' }).click();
  await expect
    .poll(async () =>
      (await step6(page)).notices.some((notice) => /The Calling is classless only/.test(notice)),
    )
    .toBe(true);
  expect(await questIs(page, CLASS_QUEST.calling)).toBe('active');
  await talk(page);
  await expect(questItem(page, 'The Calling')).toContainText('Classless only');
  await expect(questItem(page, 'The Calling').getByRole('button', { name: 'Turn in' })).toHaveCount(
    0,
  );

  // The Unbinding Stone pays a Class Change item, once.
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: 'Complete The Unbinding Stone' }).click();
  await expect.poll(() => questIs(page, CLASS_QUEST.unbinding)).toBe('ready');
  await talk(page);
  await questItem(page, 'The Unbinding Stone').getByRole('button', { name: 'Turn in' }).click();
  await expect.poll(() => questIs(page, CLASS_QUEST.unbinding)).toBe('done');
  const paid = await probe6(page);
  const stone = paid.bag.find((item) => item.slot === 'consumable');
  expect(stone?.name).toBe('Class Change');
  expect(['epic', 'legendary', 'mythical', 'unique']).toContain(stone?.rarity);
  await expect(
    questItem(page, 'The Unbinding Stone').getByRole('button', { name: 'Accept' }),
  ).toHaveCount(0);
  await page.keyboard.press('Escape');

  // Use it: confirm, then classless. Level, gear and quests stay.
  await page.keyboard.press('KeyI');
  const inventory = page.getByRole('dialog', { name: 'Inventory' });
  await inventory.getByRole('listitem', { name: /Class Change/ }).click();
  await inventory.getByRole('button', { name: 'Use', exact: true }).click();
  const confirm = page.getByRole('alertdialog', { name: 'Confirm Class Change' });
  await confirm.getByRole('button', { name: 'Become classless' }).click();
  await expect.poll(async () => (await step6(page)).characterClass).toBeNull();
  expect((await probe6(page)).bag.some((item) => item.slot === 'consumable')).toBe(false);
  await page.keyboard.press('Escape');

  // Classless again, The Calling can be completed, turned in, and offers all three classes.
  await page.getByRole('button', { name: 'Complete The Calling' }).click();
  await expect.poll(() => questIs(page, CLASS_QUEST.calling)).toBe('ready');
  await talk(page);
  await questItem(page, 'The Calling').getByRole('button', { name: 'Turn in' }).click();
  await expect.poll(() => questIs(page, CLASS_QUEST.calling)).toBe('done');
  const choice = page.getByRole('dialog', { name: 'Choose a class' });
  await expect(choice).toBeVisible();
  for (const name of ['Warrior', 'Archer', 'Mage']) {
    await expect(choice.getByRole('button', { name: `Become ${name}` })).toBeVisible();
  }
  // Path B ignores stat thresholds, so the dialog shows no "Needs" lines.
  await expect(choice).not.toContainText('Needs');
  await choice.getByRole('button', { name: 'Become Mage' }).click();
  await expect.poll(async () => (await step6(page)).characterClass?.id).toBe('mage');
  const mage = await probe6(page);
  expect(['legendary', 'mythical', 'unique']).toContain(mage.characterClass?.rarity);
  expect(mage.skills.map((skill) => skill.unlocked)).toEqual([true, true, true]);

  // Saved and reloaded: the town quest stays done and cannot be taken again.
  await debugButton(page, 'Save now');
  await expect
    .poll(async () => ((await readSlot(page))?.data.class as { id: string } | null)?.id)
    .toBe('mage');
  await page.reload();
  await gameReady(page);
  await expect.poll(async () => (await step6(page)).characterClass?.id).toBe('mage');
  expect(await questIs(page, CLASS_QUEST.unbinding)).toBe('done');
  await debugButton(page, 'Reset quests');
  expect(await questIs(page, CLASS_QUEST.unbinding)).toBe('done');
  expect(await questIs(page, QUEST.wolves)).toBe('available');
});

test('Warrior: Cleave, Shield Bash and Whirlwind hit the boss; Bash stuns it', async ({ page }) => {
  await start(page);
  await enterBossFight(page);
  await setClass(page, 'warrior', 'legendary');
  await castAll(page, [['KeyQ', 'cleave']]);
  const before = await probe6(page);
  if (!before.boss) throw new Error('no boss');
  await aimAt(page, before.boss.x, before.boss.y);
  // A Shield Bash stun lasts 30 ticks (1.5 s). Hold the sim before the cast
  // and step it from here, so a slow runner cannot let the stun run out
  // before the check.
  await holdSim(page, true);
  await castWithKeyHeld(page, 'KeyF', 'shield-bash');
  const bashed = await step6(page, 0, 0, 1);
  expect(bossOf(bashed)?.stunned).toBe(true);
  expect(bashed.boss?.hp ?? 0).toBeLessThan(before.boss.hp);
  await holdSim(page, false);
  await castAll(page, [['KeyR', 'whirlwind']]);
});

test('Archer: Multi-Shot, Roll Back and Arrow Rain hit the boss', async ({ page }) => {
  await start(page);
  await enterBossFight(page);
  await setClass(page, 'archer', 'legendary');
  await castAll(page, [
    ['KeyQ', 'multi-shot'],
    ['KeyF', 'roll-back'],
    ['KeyR', 'arrow-rain'],
  ]);
});

test('Mage: Fireball, Frost Nova and Meteor hit the boss; Nova slows it', async ({ page }) => {
  await start(page);
  await enterBossFight(page);
  await setClass(page, 'mage', 'legendary');
  await castAll(page, [['KeyQ', 'fireball']]);
  const before = await probe6(page);
  if (!before.boss) throw new Error('no boss');
  await aimAt(page, before.boss.x, before.boss.y);
  // Frost Nova's slow on the boss is short (halved for bosses). Hold the sim
  // and step it, so a slow runner cannot let it run out before the check.
  await holdSim(page, true);
  await castWithKeyHeld(page, 'KeyF', 'frost-nova');
  const novaed = await step6(page, 0, 0, 1);
  expect(bossOf(novaed)?.slowed).toBe(true);
  expect(novaed.boss?.hp ?? 0).toBeLessThan(before.boss.hp);
  await holdSim(page, false);
  await castAll(page, [['KeyR', 'meteor']]);
});

test('an Epic class has R locked until the debug unlock', async ({ page }) => {
  await start(page);
  await setClass(page, 'archer', 'epic');
  const bar = page.getByRole('region', { name: 'Class skills' });
  await expect(bar.getByRole('button', { name: /^R Arrow Rain Legendary\+/ })).toBeDisabled();
  const unlock = page.getByRole('checkbox', { name: 'Unlock Legendary+ skills at any rarity' });
  await unlock.click();
  await expect(unlock).toBeChecked();
  await expect(bar.getByRole('button', { name: 'R Arrow Rain Ready' })).toBeEnabled();
  await debugButton(page, 'Make classless');
  await expect(bar).toBeHidden();
  // Classless: R is the old debug respawn key again, and Q does nothing.
  await page.keyboard.press('KeyQ');
  expect((await step6(page)).lastSkill).toBeNull();
});

test('the boss closes the gap in phase one with a telegraphed charge or volley', async ({
  page,
}) => {
  await start(page);
  await page.getByRole('checkbox', { name: 'God mode' }).click();
  // Hold the sim before entering the boss room and step it from here on, so no
  // real-time ticks run on slow frames. When the hold started only after the
  // boss engaged, slow frames let the boss close in and get south of the
  // player first; the back-off then walked south into the corridor and stuck
  // on its east wall, and the poll waited out its 30 s.
  await holdSim(page, true);
  try {
    await debugButton(page, 'Boss room');
    await expect.poll(async () => (await step6(page)).zoneId).toBe('dungeon');
    await expect
      .poll(async () => (await step6(page, 0, -1, 4)).boss?.engaged ?? false, { timeout: 20_000 })
      .toBe(true);
    // Back off to 5+ tiles and keep that distance: the boss must answer at range.
    const seen = new Set<string>();
    let disengaged: string | null = null;
    let stuck: string | null = null;
    let stillBackOffs = 0;
    await expect
      .poll(
        async () => {
          const now = await step6(page, 0, 0, 2);
          if (!now.boss) return false;
          if (!now.boss.engaged) {
            // Fail fast instead of waiting out the timeout.
            disengaged = `the boss disengaged at (${now.x.toFixed(1)}, ${now.y.toFixed(1)})`;
            return true;
          }
          const distance = Math.hypot(now.boss.x - now.x, now.boss.y - now.y);
          // The Warden's home is (10, 5) and its leash is 11.5 tiles. Back off
          // south only while the player stays well inside the leash; otherwise
          // open the gap sideways across the hall.
          if (distance < 5) {
            const fromHome = Math.hypot(now.x - BOSS_HOME.x, now.y - BOSS_HOME.y);
            if (fromHome < LEASH_BACK_OFF_LIMIT) await step6(page, 0, 1, 3);
            else await step6(page, now.x < BOSS_HOME.x ? -1 : 1, 0, 3);
            const after = await probe6(page);
            const moved = Math.hypot(after.x - now.x, after.y - now.y);
            stillBackOffs = moved < 0.05 ? stillBackOffs + 1 : 0;
            if (stillBackOffs >= 5) {
              // Fail fast when the back-off cannot move the player (a wall).
              stuck = `the back-off did not move the player from (${after.x.toFixed(1)}, ${after.y.toFixed(1)})`;
              return true;
            }
          }
          for (const mark of now.telegraphs) {
            if (distance >= 3.5) seen.add(mark.attack);
          }
          return seen.has('charge') || seen.has('volley');
        },
        { timeout: 30_000, intervals: [50] },
      )
      .toBe(true);
    expect(disengaged).toBeNull();
    expect(stuck).toBeNull();
    expect((await probe6(page)).boss?.phase).toBe(1);
  } finally {
    await holdSim(page, false);
  }
});

test('boss drops survive a reload straight after the kill', async ({ page }) => {
  await start(page);
  await page.getByRole('checkbox', { name: 'God mode' }).click();
  await debugButton(page, 'Boss room');
  await expect.poll(async () => (await step6(page)).zoneId).toBe('dungeon');
  await debugButton(page, 'Kill boss');
  await expect.poll(async () => (await step6(page)).ground.length).toBeGreaterThanOrEqual(2);
  const drops = (await probe6(page)).ground.map((item) => item.name).sort();
  await debugButton(page, 'Save now');
  await expect
    .poll(async () => ((await readSlot(page))?.data.ground as unknown[] | undefined)?.length ?? 0)
    .toBe(drops.length);
  await page.reload();
  await gameReady(page);
  await expect.poll(async () => (await step6(page)).zoneId, { timeout: 15_000 }).toBe('dungeon');
  expect((await probe6(page)).ground.map((item) => item.name).sort()).toEqual(drops);
});
