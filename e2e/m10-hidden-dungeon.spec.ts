import { expect, test, type Page } from '@playwright/test';
import {
  SAVE_VERSION,
  debugButton,
  leaveGame,
  readSlot,
  start,
  writeSlot,
  type Stored,
} from './m5.helpers.ts';
import { holdSim, step6 } from './m6.helpers.ts';

interface M10Probe {
  zoneId: string;
  x: number;
  y: number;
  tick: number;
  gold: number;
  maxHp: number;
  mountGrade: string | null;
  mounted: boolean;
  moveSpeedMultiplier: number;
  hiddenDungeonOpen: boolean;
  mountDropEffect: { grade: string; zoneId: string } | null;
  boss: { maxHp: number } | null;
  monsters: { id: string; kind: string; hp: number; maxHp: number }[];
  monsterDamage: Record<string, number>;
  monsterDefence: Record<string, number>;
  bag: { instanceId: string; rarity: string }[];
  ground: { instanceId: string; rarity: string }[];
}

async function p10(page: Page, x = 0, y = 0, ticks = 2): Promise<M10Probe> {
  return (await step6(page, x, y, ticks)) as unknown as M10Probe;
}

function panel(page: Page) {
  return page.getByRole('region', { name: 'Developer debug panel' });
}

async function begin(page: Page): Promise<void> {
  await start(page);
  await holdSim(page, true);
  if (!(await panel(page).getByLabel('God mode').isChecked())) {
    await panel(page).getByLabel('God mode').click();
  }
  await expect
    .poll(async () => {
      await p10(page);
      return panel(page).getByLabel('God mode').isChecked();
    })
    .toBe(true);
}

async function zone(page: Page, button: string, id: string): Promise<void> {
  await debugButton(page, button);
  await expect.poll(async () => (await p10(page)).zoneId).toBe(id);
  await p10(page, 0, 0, 20);
}

async function at(page: Page, x: number, y: number): Promise<void> {
  await panel(page).getByLabel('Teleport X').fill(String(x));
  await panel(page).getByLabel('Teleport Y').fill(String(y));
  await debugButton(page, 'Go');
  await expect
    .poll(async () => {
      const s = await p10(page);
      return Math.hypot(s.x - x, s.y - y);
    })
    .toBeLessThan(0.01);
  await p10(page, 0, 0, 20);
}

async function travel(page: Page, x: number, y: number, destination: string): Promise<M10Probe> {
  for (let i = 0; i < 80; i += 1) {
    const s = await p10(page, x, y, 1);
    if (s.zoneId === destination) return s;
  }
  throw new Error('did not reach ' + destination);
}

async function press(page: Page, key: string): Promise<void> {
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  await page.keyboard.press(key);
}

async function openAndEnter(page: Page): Promise<void> {
  await zone(page, 'Hidden entrance', 'wilds');
  await at(page, 34.5, 7);
  const prompt = page.getByRole('region', { name: 'Hidden entrance' });
  await prompt.getByRole('button', { name: 'E — Lay a hand on the sealed stone' }).click();
  await expect.poll(async () => (await p10(page)).hiddenDungeonOpen).toBe(true);
  await travel(page, 0, -1, 'hidden-dungeon');
  await p10(page, 0, 0, 20);
}

async function save(page: Page): Promise<Stored> {
  await debugButton(page, 'Save now');
  await expect.poll(async () => (await readSlot(page))?.version).toBe(SAVE_VERSION);
  await p10(page);
  const stored = await readSlot(page);
  if (!stored) throw new Error('no save');
  return stored;
}

async function plant(page: Page, record: Stored): Promise<void> {
  await leaveGame(page);
  await writeSlot(page, record);
  await begin(page);
}

test('M10: the cairn gives a clue, the sealed stone blocks entry, and E opens the way in and back', async ({
  page,
}) => {
  await begin(page);
  await zone(page, 'The Wilds', 'wilds');
  const prompt = page.getByRole('region', { name: 'Hidden entrance' });
  await expect(prompt).toHaveCount(0);

  await at(page, 32.5, 10);
  await expect(prompt).toContainText('Cold wind breathes through the planked stone');
  await expect(prompt.getByRole('button')).toHaveCount(0);

  await at(page, 34.5, 7);
  await p10(page, 0, -1, 10);
  await p10(page, 0, -1, 10);
  expect((await p10(page)).zoneId).toBe('wilds');
  expect((await p10(page)).hiddenDungeonOpen).toBe(false);
  await expect(prompt.getByRole('button')).toBeVisible();

  // Step back, open with E, and see the open passage before walking in.
  await at(page, 34.5, 7);
  await press(page, 'KeyE');
  await expect.poll(async () => (await p10(page)).hiddenDungeonOpen).toBe(true);
  await expect(prompt).toContainText('Walk into the glowing threshold');
  expect((await p10(page)).zoneId).toBe('wilds');

  const entered = await travel(page, 0, -1, 'hidden-dungeon');
  expect(entered.x).toBeCloseTo(9, 4);
  expect(entered.y).toBeCloseTo(18.8, 4);
  await p10(page, 0, 0, 20);
  const back = await travel(page, 0, 1, 'wilds');
  expect(back.x).toBeCloseTo(35, 4);
  expect(back.y).toBeCloseTo(7.3, 4);
  expect(back.hiddenDungeonOpen).toBe(true);

  await p10(page, 0, 0, 20);
  await at(page, 34.5, 7);
  await travel(page, 0, -1, 'hidden-dungeon');
});

test('M10: hidden dungeon monsters are stronger than the regular dungeon monsters', async ({
  page,
}) => {
  await begin(page);
  await zone(page, 'Dungeon hall', 'dungeon');
  const regular = await p10(page);
  await zone(page, 'Whispering Hollow', 'hidden-dungeon');
  const hidden = await p10(page);
  expect(hidden.monsters).toHaveLength(8);
  const expected: Record<string, number[]> = {
    slime: [43.2, 9.75, 2],
    wolf: [70.2, 14.55, 2],
    bandit: [100.8, 21, 4],
    boar: [138.6, 25.95, 5],
  };
  for (const m of hidden.monsters) {
    expect([m.maxHp, hidden.monsterDamage[m.id], hidden.monsterDefence[m.id]]).toEqual(
      expected[m.kind],
    );
  }
  const caves = regular.monsters;
  expect(caves.length).toBeGreaterThan(0);
  let slimes = 0;
  for (const cave of caves) {
    if (cave.kind !== 'slime') continue;
    slimes += 1;
    expect([cave.maxHp, regular.monsterDamage[cave.id], regular.monsterDefence[cave.id]]).toEqual([
      24, 6.5, 0,
    ]);
    expect(expected['slime']?.[0] ?? 0).toBeGreaterThan(cave.maxHp);
    expect(expected['slime']?.[1] ?? 0).toBeGreaterThan(regular.monsterDamage[cave.id] ?? 0);
    expect(expected['slime']?.[2] ?? 0).toBeGreaterThan(regular.monsterDefence[cave.id] ?? 0);
  }
  expect(slimes).toBeGreaterThan(0);
});

test('M10: kills in the hidden dungeon use its rarer loot table', async ({ page }) => {
  await begin(page);
  await panel(page).getByLabel('Drop rate multiplier').fill('1000');
  await debugButton(page, 'Set drop rate');

  const seen = new Set<string>();
  const counts: Record<string, { total: number; high: number }> = {};
  for (const [button, id] of [
    ['Whispering Hollow', 'hidden-dungeon'],
    ['The Wilds', 'wilds'],
  ] as const) {
    const count = { total: 0, high: 0 };
    counts[id] = count;
    await zone(page, button, id);
    for (let wave = 0; wave < 12; wave += 1) {
      await debugButton(page, 'Clear inventory');
      await debugButton(page, 'Spawn each');
      await p10(page);
      await debugButton(page, 'Kill all');
      const s = await p10(page);
      // Read live items before the 64-item ground limit removes old ones.
      for (const item of [...s.ground, ...s.bag]) {
        if (seen.has(item.instanceId)) continue;
        seen.add(item.instanceId);
        count.total += 1;
        if (item.rarity !== 'common' && item.rarity !== 'rare') count.high += 1;
      }
      expect(s.zoneId).toBe(id);
      expect(s.monsters.filter((m) => m.kind !== 'cave-warden')).toHaveLength(0);
    }
  }
  const hidden = counts['hidden-dungeon'];
  const wilds = counts['wilds'];
  if (!hidden || !wilds) throw new Error('no samples');
  expect(hidden.total).toBeGreaterThanOrEqual(40);
  expect(wilds.total).toBeGreaterThanOrEqual(40);
  const hiddenShare = hidden.high / hidden.total;
  const wildsShare = wilds.high / wilds.total;
  expect(hiddenShare).toBeGreaterThan(0.25);
  expect(hiddenShare).toBeLessThan(0.6);
  expect(wildsShare).toBeLessThan(0.32);
  expect(hiddenShare).toBeGreaterThan(wildsShare);
});

test('M10: entering dismounts, mounts drop only inside, and higher drops upgrade the character', async ({
  page,
}) => {
  await begin(page);
  const baseHp = (await p10(page)).maxHp;
  await expect(panel(page).getByRole('button', { name: 'Rare mount drop' })).toBeDisabled();

  // A version 10 character outside the entrance owns the Common mount and is riding.
  await zone(page, 'Hidden entrance', 'wilds');
  const outside = await save(page);
  await plant(page, {
    version: 10,
    data: (() => {
      const data: Record<string, unknown> = {
        ...outside.data,
        revision: 10,
        mountGrade: 'common',
        mounted: true,
      };
      delete data['hiddenDungeonOpen'];
      return data;
    })(),
  });
  expect((await p10(page)).mounted).toBe(true);
  expect((await p10(page)).mountGrade).toBe('common');

  await at(page, 34.5, 7);
  await press(page, 'KeyE');
  await expect.poll(async () => (await p10(page)).hiddenDungeonOpen).toBe(true);
  expect((await p10(page)).mounted).toBe(true);
  await travel(page, 0, -1, 'hidden-dungeon');
  expect((await p10(page)).mounted).toBe(false);
  await press(page, 'KeyM');
  expect((await p10(page)).mounted).toBe(false);
  await expect(page.getByRole('button', { name: 'M Summon mount' })).toBeDisabled();
  const regularBoss = (await p10(page)).boss;
  if (!regularBoss) throw new Error('no boss');

  await debugButton(page, 'Epic mount drop');
  await expect.poll(async () => (await p10(page)).mountGrade).toBe('epic');
  let s = await p10(page);
  expect(s.mounted).toBe(false);
  expect(s.maxHp).toBe(baseHp + 24);
  expect(s.mountDropEffect).toMatchObject({ grade: 'epic', zoneId: 'hidden-dungeon' });
  expect(s.boss?.maxHp ?? 0).toBeGreaterThan(regularBoss.maxHp);
  await expect(page.locator('.loot-toasts')).toContainText('Mount drop: Epic mount!');

  const gold = s.gold;
  await debugButton(page, 'Rare mount drop');
  await expect.poll(async () => (await p10(page)).gold).toBe(gold + 40);
  expect((await p10(page)).mountGrade).toBe('epic');

  await press(page, 'KeyC');
  const sheet = page.getByRole('dialog', { name: 'Character sheet' });
  await expect(sheet.getByLabel('Mount', { exact: true })).toContainText('Mount: Epic');
  await page.keyboard.press('Escape');

  await p10(page, 0, 0, 20);
  s = await travel(page, 0, 1, 'wilds');
  expect(s.mounted).toBe(false);
  await press(page, 'KeyM');
  await expect.poll(async () => (await p10(page)).mounted).toBe(true);
  expect((await p10(page)).moveSpeedMultiplier).toBeCloseTo(1.6, 5);
  // Killing monsters outside never drops mounts.
  await debugButton(page, 'Kill all');
  await p10(page);
  expect((await p10(page)).mountGrade).toBe('epic');
});

test('M10: actual hidden dungeon kills can drop a mount for a player with none', async ({
  page,
}) => {
  await begin(page);
  await zone(page, 'The Wilds', 'wilds');
  for (let wave = 0; wave < 5; wave += 1) {
    await debugButton(page, 'Kill all');
    await p10(page);
    await debugButton(page, 'Spawn each');
    await p10(page);
  }
  expect((await p10(page)).mountGrade).toBeNull();

  await zone(page, 'Whispering Hollow', 'hidden-dungeon');
  let s = await p10(page);
  for (let wave = 0; wave < 60 && s.mountGrade === null; wave += 1) {
    await debugButton(page, 'Spawn each');
    await p10(page);
    await debugButton(page, 'Kill all');
    s = await p10(page);
  }
  expect(['rare', 'epic', 'legendary']).toContain(s.mountGrade);
  expect(s.mounted).toBe(false);
  expect(s.mountDropEffect?.zoneId).toBe('hidden-dungeon');
});

test('M10: version 10 migrates, and a version 11 save inside the hidden dungeon reloads', async ({
  page,
}) => {
  await begin(page);
  await zone(page, 'Hidden entrance', 'wilds');
  const outside = await save(page);
  expect(outside.data['hiddenDungeonOpen']).toBe(false);
  const old: Record<string, unknown> = { ...outside.data, revision: 10 };
  delete old['hiddenDungeonOpen'];
  await plant(page, { version: 10, data: old });
  await expect.poll(async () => (await readSlot(page))?.version).toBe(11);
  expect((await readSlot(page))?.data['hiddenDungeonOpen']).toBe(false);
  expect((await p10(page)).zoneId).toBe('wilds');
  expect((await p10(page)).hiddenDungeonOpen).toBe(false);

  await openAndEnter(page);
  await debugButton(page, 'Legendary mount drop');
  await expect.poll(async () => (await p10(page)).mountGrade).toBe('legendary');
  const before = await p10(page);
  const stored = await save(page);
  expect(stored.version).toBe(11);
  expect(stored.data).toMatchObject({
    zoneId: 'hidden-dungeon',
    hiddenDungeonOpen: true,
    mountGrade: 'legendary',
    mounted: false,
  });

  await page.reload();
  await begin(page);
  const loaded = await p10(page);
  expect(loaded.zoneId).toBe('hidden-dungeon');
  expect(loaded.x).toBeCloseTo(before.x, 4);
  expect(loaded.y).toBeCloseTo(before.y, 4);
  expect(loaded.hiddenDungeonOpen).toBe(true);
  expect(loaded.mountGrade).toBe('legendary');
  expect(loaded.mounted).toBe(false);
  await expect(page.getByRole('button', { name: 'M Summon mount' })).toBeDisabled();

  await p10(page, 0, 0, 20);
  await travel(page, 0, 1, 'wilds');
});
