import { expect, type Page } from '@playwright/test';

export interface QuestProbe {
  id: string;
  status: 'available' | 'active' | 'ready' | 'done';
  progress: number;
}

export interface M5Probe {
  tick: number;
  x: number;
  y: number;
  zoneId: string;
  alive: boolean;
  xp: number;
  gold: number;
  nearQuestGiver: boolean;
  quests: QuestProbe[];
  world: { bossDefeated: boolean; bossKills: number };
  bag: { instanceId: string; name: string; rarity: string; slot: string }[];
  ground: { name: string; rarity: string; x: number; y: number }[];
  herbs: { id: string; x: number; y: number; ready: boolean }[];
  telegraphs: { attack: string; x: number; y: number; radius: number; landTick: number }[];
  notices: string[];
  boss: {
    zoneId: string;
    x: number;
    y: number;
    hp: number;
    maxHp: number;
    alive: boolean;
    phase: 1 | 2;
    engaged: boolean;
    provoked: boolean;
    casting: string | null;
  } | null;
}

export const QUEST = {
  wolves: 'example-slay-wolves',
  herbs: 'example-bring-herbs',
  boss: 'example-defeat-boss',
} as const;

/**
 * Generous budgets for a loaded machine. The sim only ticks on a Phaser frame,
 * and a software-rendered page under CPU load can drop to well under one tick
 * a second, or take more than 10 s to boot (the HUD reads 0/0 until then).
 */
export const BOOT_TIMEOUT = 90_000;
export const TICK_TIMEOUT = 60_000;

/** True once the page has published the sim probe and the stepper. */
async function probePublished(page: Page): Promise<boolean> {
  return page.evaluate(() => {
    const target = window as unknown as { __journey?: unknown; __journeyAdvance?: unknown };
    return target.__journey !== undefined && typeof target.__journeyAdvance === 'function';
  });
}

/**
 * Waits for the game to finish booting and to run: the sim probe is published
 * and the HUD shows a real HP bar (not the 0/0 placeholder).
 */
export async function waitForBoot(page: Page): Promise<void> {
  await expect.poll(() => probePublished(page), { timeout: BOOT_TIMEOUT }).toBe(true);
  const hp = page.locator('.hp-value');
  await expect
    .poll(async () => ((await hp.count()) > 0 ? ((await hp.textContent()) ?? '') : ''), {
      timeout: BOOT_TIMEOUT,
    })
    .toMatch(/^[1-9]\d*\/\d+$/);
}

/** Waits until the sim has advanced at least `ticks` ticks past `fromTick`. */
export async function waitForTicks(page: Page, fromTick: number, ticks: number): Promise<void> {
  await expect
    .poll(async () => (await probe(page)).tick, { timeout: TICK_TIMEOUT })
    .toBeGreaterThanOrEqual(fromTick + ticks);
}

/**
 * Leaves the title screen (shown at "/" without ?debug=1) by starting a new
 * game in slot 1, which is empty in a fresh test context.
 */
export async function newGameFromTitle(page: Page): Promise<void> {
  await page.getByRole('button', { name: /New Game/ }).click({ timeout: BOOT_TIMEOUT });
  await page
    .getByRole('article', { name: 'Slot 1' })
    .getByRole('button', { name: 'Start here' })
    .click();
}

export async function start(page: Page): Promise<void> {
  await page.goto('/?debug=1');
  await expect(page.getByRole('region', { name: 'Developer debug panel' })).toBeVisible({
    timeout: BOOT_TIMEOUT,
  });
  await waitForBoot(page);
}
export async function probe(page: Page): Promise<M5Probe> {
  return page.evaluate(() => {
    const value = (window as unknown as { __journey?: M5Probe }).__journey;
    if (!value) throw new Error('sim probe is not published');
    return value;
  });
}

/**
 * Steps the real sim a few ticks (queued UI commands apply on a tick) and
 * returns the probe. Used inside polls so a stalled rAF loop cannot hang a test.
 */
export async function step(page: Page, x = 0, y = 0, steps = 2): Promise<M5Probe> {
  await page.evaluate(
    ({ x, y, steps }) => {
      const advance = (
        window as unknown as {
          __journeyAdvance?: (x: number, y: number, steps?: number) => void;
        }
      ).__journeyAdvance;
      if (typeof advance !== 'function') throw new Error('__journeyAdvance is not published');
      advance(x, y, steps);
    },
    { x, y, steps },
  );
  return probe(page);
}

export async function questStatus(page: Page, id: string): Promise<string | undefined> {
  return (await step(page)).quests.find((quest) => quest.id === id)?.status;
}

/** Talks to the giver with E. The player must be standing in talk range. */
export async function talk(page: Page): Promise<void> {
  await expect.poll(async () => (await step(page)).nearQuestGiver).toBe(true);
  await expect(page.getByText('Press E to talk to Elder Maren')).toBeVisible();
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  await page.keyboard.press('KeyE');
  await expect(page.getByRole('dialog', { name: 'Elder Maren' })).toBeVisible();
}

export async function accept(page: Page, title: string, id: string): Promise<void> {
  const giver = page.getByRole('dialog', { name: 'Elder Maren' });
  await giver
    .getByRole('listitem', { name: title })
    .getByRole('button', { name: 'Accept' })
    .click();
  await expect.poll(() => questStatus(page, id)).toBe('active');
}

export async function turnIn(page: Page, title: string, id: string): Promise<void> {
  const giver = page.getByRole('dialog', { name: 'Elder Maren' });
  await giver
    .getByRole('listitem', { name: title })
    .getByRole('button', { name: 'Turn in' })
    .click();
  await expect.poll(() => questStatus(page, id)).toBe('done');
}

export async function debugButton(page: Page, name: string): Promise<void> {
  const panel = page.getByRole('region', { name: 'Developer debug panel' });
  await panel.getByRole('button', { name, exact: true }).click();
}

export async function goTown(page: Page): Promise<void> {
  await debugButton(page, 'Town');
  await expect.poll(async () => (await step(page)).zoneId).toBe('town');
}

export interface Stored {
  version: number;
  data: Record<string, unknown>;
}

export async function readSlot(page: Page, slotId = 'slot-1'): Promise<Stored | null> {
  return page.evaluate(
    (key) =>
      new Promise<Stored | null>((resolve, reject) => {
        const open = indexedDB.open('mmorpg-poc', 1);
        open.onerror = () => reject(open.error ?? new Error('open failed'));
        open.onsuccess = () => {
          const db = open.result;
          const request = db.transaction('saves', 'readonly').objectStore('saves').get(key);
          request.onsuccess = () => {
            db.close();
            resolve((request.result as Stored | undefined) ?? null);
          };
          request.onerror = () => reject(request.error ?? new Error('get failed'));
        };
      }),
    slotId,
  );
}

export async function writeSlot(page: Page, record: Stored, slotId = 'slot-1'): Promise<void> {
  await page.evaluate(
    ({ value, key }) =>
      new Promise<void>((resolve, reject) => {
        const open = indexedDB.open('mmorpg-poc', 1);
        open.onerror = () => reject(open.error ?? new Error('open failed'));
        open.onsuccess = () => {
          const db = open.result;
          const tx = db.transaction('saves', 'readwrite');
          tx.objectStore('saves').put(value, key);
          tx.oncomplete = () => {
            db.close();
            resolve();
          };
          tx.onerror = () => reject(tx.error ?? new Error('put failed'));
        };
      }),
    { value: record, key: slotId },
  );
}

/**
 * Leaves the game for a same-origin page with no game on it, so the game's
 * unload flush cannot overwrite a record the test is about to plant.
 */
export async function leaveGame(page: Page): Promise<void> {
  await page.route('**/blank-for-save-test', (route) =>
    route.fulfill({ contentType: 'text/html', body: '<!doctype html><title>blank</title>' }),
  );
  await page.goto('/blank-for-save-test');
}

/** Waits for a freshly loaded page to boot and run (a reload, for example). */
export async function gameReady(page: Page): Promise<void> {
  await waitForBoot(page);
}

/** The save version this build writes. */
export const SAVE_VERSION = 11;

/** A current save's data turned back into version 8 data (no save time, no time played). */
/** A current save's data turned back into version 9 data (no mount). */
export function asVersion9(data: Record<string, unknown>): Record<string, unknown> {
  const old: Record<string, unknown> = { ...data, revision: 9 };
  delete old.mountGrade;
  delete old.mounted;
  delete old.hiddenDungeonOpen;
  return old;
}

/** A current save's data turned back into version 8 data (no save time, no time played). */
export function asVersion8(data: Record<string, unknown>): Record<string, unknown> {
  const old: Record<string, unknown> = { ...asVersion9(data), revision: 8 };
  delete old.savedAt;
  delete old.playTicks;
  return old;
}

/** A current save's data turned back into version 7 data (no mana, no saved cooldowns). */
export function asVersion7(data: Record<string, unknown>): Record<string, unknown> {
  const old: Record<string, unknown> = { ...asVersion8(data), revision: 7 };
  delete old.mana;
  delete old.skillCooldowns;
  return old;
}

/** A current save's data turned back into version 6 data (no class, no ground items). */
export function asVersion6(data: Record<string, unknown>): Record<string, unknown> {
  const old: Record<string, unknown> = { ...asVersion7(data), revision: 6 };
  delete old.class;
  delete old.classChoicePending;
  delete old.ground;
  // Version 6 had no class or town quests.
  const quests = (data.quests as { id: string }[] | undefined) ?? [];
  old.quests = quests.filter((quest) => !V7_QUESTS.has(quest.id));
  return old;
}

const V7_QUESTS = new Set(['special-class-quest', 'class-change-town-quest']);
