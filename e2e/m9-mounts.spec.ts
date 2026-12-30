import { expect, test, type Page } from '@playwright/test';
import {
  SAVE_VERSION,
  accept,
  asVersion9,
  debugButton,
  goTown,
  leaveGame,
  readSlot,
  start,
  talk,
  turnIn,
  writeSlot,
} from './m5.helpers.ts';
import { step6 } from './m6.helpers.ts';

const MOUNT_QUEST = 'mount-common-quest';
const TITLE = 'A Steed for the Road';

interface M9Probe {
  zoneId: string;
  level: number;
  mountGrade: string | null;
  mounted: boolean;
  moveSpeedMultiplier: number;
  maxHp: number;
  quests: { id: string; status: string; progress: number }[];
  monsters: { id: string; kind: string; hp: number; maxHp: number }[];
  boss: { hp: number; maxHp: number } | null;
}

async function probe9(page: Page): Promise<M9Probe> {
  return (await step6(page)) as unknown as M9Probe;
}

async function holdSim(page: Page, hold: boolean): Promise<void> {
  await page.evaluate((value) => {
    const hold = (window as unknown as { __journeyHoldSim?: (hold: boolean) => void })
      .__journeyHoldSim;
    if (typeof hold !== 'function') throw new Error('__journeyHoldSim is not published');
    hold(value);
  }, hold);
}

async function setLevel(page: Page, level: number): Promise<void> {
  const panel = page.getByRole('region', { name: 'Developer debug panel' });
  await panel.getByLabel('Level', { exact: true }).fill(String(level));
  await panel.getByRole('button', { name: 'Set level' }).click();
  await expect.poll(async () => (await probe9(page)).level).toBe(level);
}

async function teleportHere(page: Page, x: number, y: number): Promise<void> {
  const panel = page.getByRole('region', { name: 'Developer debug panel' });
  await panel.getByLabel('Teleport X').fill(String(x));
  await panel.getByLabel('Teleport Y').fill(String(y));
  await panel.getByRole('button', { name: 'Go', exact: true }).click();
  await step6(page);
}

/** Walks east for a fixed number of stepped ticks and returns the distance. */
async function walk(page: Page): Promise<number> {
  await teleportHere(page, 12, 12);
  await step6(page, 0, 0, 20);
  const from = await step6(page, 0, 0, 1);
  let last = from;
  for (let i = 0; i < 5; i += 1) last = await step6(page, 1, 0, 2);
  return Math.hypot(last.x - from.x, last.y - from.y);
}

async function grantCommonMount(page: Page): Promise<void> {
  await setLevel(page, 5);
  await goTown(page);
  await talk(page);
  await accept(page, TITLE, MOUNT_QUEST);
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: 'Complete ' + TITLE }).click();
  await goTown(page);
  await talk(page);
  await turnIn(page, TITLE, MOUNT_QUEST);
  await expect.poll(async () => (await probe9(page)).mountGrade).toBe('common');
  await page.keyboard.press('Escape');
}

test('M9: the Elder Maren mount quest is locked below level 5 and grants the Common mount', async ({
  page,
}) => {
  await start(page);
  await holdSim(page, true);
  await talk(page);
  const giver = page.getByRole('dialog', { name: 'Elder Maren' });
  const quest = giver.getByRole('listitem', { name: TITLE });
  await expect(quest).toContainText('Requires level 5');
  await expect(quest).toContainText('Common mount');
  await expect(quest.getByRole('button', { name: 'Accept' })).toBeDisabled();
  await page.keyboard.press('Escape');

  await grantCommonMount(page);
  const state = await probe9(page);
  expect(state.mountGrade).toBe('common');
  expect(state.mounted).toBe(false);
  await expect(page.getByRole('button', { name: 'M Summon mount' })).toBeVisible();

  // The character sheet shows the mount bonus like gear stats.
  await page.keyboard.press('KeyC');
  const sheet = page.getByRole('dialog', { name: 'Character sheet' });
  await expect(sheet.getByLabel('Mount', { exact: true })).toContainText('Mount: Common');
  await expect(sheet.getByLabel('Mount', { exact: true })).toContainText('VIT +1');
  await expect(sheet.getByLabel(/^VIT /)).toContainText('mount +1');
});

test('M9: M and the mount button summon and dismiss, and riding is 30% faster', async ({
  page,
}) => {
  await start(page);
  await holdSim(page, true);
  await debugButton(page, 'Town');
  const base = await walk(page);
  expect(base).toBeGreaterThan(0.3);

  await grantCommonMount(page);
  await debugButton(page, 'Town');
  // Owned but not riding: same speed, and the stat bonus is already on.
  expect((await walk(page)) / base).toBeCloseTo(1, 2);

  await page.keyboard.press('KeyM');
  await expect.poll(async () => (await probe9(page)).mounted).toBe(true);
  expect((await probe9(page)).moveSpeedMultiplier).toBeCloseTo(1.3, 5);
  expect((await walk(page)) / base).toBeCloseTo(1.3, 2);

  await page.getByRole('button', { name: 'M Dismiss mount' }).click();
  await expect.poll(async () => (await probe9(page)).mounted).toBe(false);
  await page.getByRole('button', { name: 'M Summon mount' }).click();
  await expect.poll(async () => (await probe9(page)).mounted).toBe(true);
  await page.keyboard.press('KeyM');
  await expect.poll(async () => (await probe9(page)).mounted).toBe(false);
});

test('M9: entering the dungeon dismounts, and the mount cannot be summoned inside', async ({
  page,
}) => {
  await start(page);
  await holdSim(page, true);
  await grantCommonMount(page);
  await page.keyboard.press('KeyM');
  await expect.poll(async () => (await probe9(page)).mounted).toBe(true);
  await debugButton(page, 'Dungeon hall');
  await expect.poll(async () => (await probe9(page)).zoneId).toBe('dungeon');
  expect((await probe9(page)).mounted).toBe(false);
  expect((await probe9(page)).mountGrade).toBe('common');
  await page.keyboard.press('KeyM');
  await step6(page, 0, 0, 3);
  expect((await probe9(page)).mounted).toBe(false);
  await expect(page.getByRole('button', { name: 'M Summon mount' })).toBeDisabled();
});

test('M9: regular monsters have the rebalanced HP', async ({ page }) => {
  await start(page);
  await holdSim(page, true);
  await debugButton(page, 'Overworld');
  await expect.poll(async () => (await probe9(page)).zoneId).toBe('overworld');
  const want: Record<string, number> = { wolf: 39, boar: 77, bandit: 56, slime: 24 };
  const monsters = (await probe9(page)).monsters;
  let seen = 0;
  for (const monster of monsters) {
    const hp = want[monster.kind];
    if (hp === undefined) continue;
    expect(monster.maxHp).toBe(hp);
    seen += 1;
  }
  expect(seen).toBeGreaterThan(0);
});

test('M9: save version 10 keeps the mount, and a version 9 save loads with no mount', async ({
  page,
}) => {
  await start(page);
  await holdSim(page, true);
  await grantCommonMount(page);
  await page.keyboard.press('KeyM');
  await expect.poll(async () => (await probe9(page)).mounted).toBe(true);
  await debugButton(page, 'Save now');
  await expect.poll(async () => (await readSlot(page))?.data.mountGrade).toBe('common');
  const stored = await readSlot(page);
  expect(stored?.version).toBe(SAVE_VERSION);
  expect(SAVE_VERSION).toBe(11);
  expect(stored?.data.mounted).toBe(true);

  await page.reload();
  await start(page);
  await holdSim(page, true);
  await expect.poll(async () => (await probe9(page)).mountGrade).toBe('common');
  expect((await probe9(page)).mounted).toBe(true);

  // A version 9 record migrates to the current version with no mount.
  const current = await readSlot(page);
  if (!current) throw new Error('no save');
  await leaveGame(page);
  await writeSlot(page, { version: 9, data: asVersion9(current.data) });
  await page.goto('/?debug=1');
  await start(page);
  await holdSim(page, true);
  await expect.poll(async () => (await readSlot(page))?.version).toBe(11);
  expect((await probe9(page)).mountGrade).toBeNull();
  expect((await readSlot(page))?.data.mountGrade).toBeNull();
});
