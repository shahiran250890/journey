import { expect, test, type Locator, type Page } from '@playwright/test';
import {
  SAVE_VERSION,
  debugButton,
  goTown,
  leaveGame,
  readSlot,
  start,
  talk,
  writeSlot,
} from './m5.helpers.ts';
import { step6 } from './m6.helpers.ts';

const VIEWPORTS = [
  { name: 'desktop', width: 1280, height: 720 },
  { name: 'phone-portrait', width: 390, height: 844 },
  { name: 'phone-landscape', width: 844, height: 390 },
] as const;

async function setLevel(page: Page, level: number): Promise<void> {
  const panel = page.getByRole('region', { name: 'Developer debug panel' });
  await panel.getByLabel('Level', { exact: true }).fill(String(level));
  await panel.getByRole('button', { name: 'Set level' }).click();
  await expect
    .poll(async () => ((await step6(page)) as unknown as { level: number }).level)
    .toBe(level);
}

/**
 * Checks that every quest action that is visible or receives pointer input has
 * its own quest title fully visible.
 */
async function assertNoOrphanQuestButtons(giver: Locator): Promise<void> {
  await giver.evaluate(
    () =>
      new Promise<void>((resolve) => {
        requestAnimationFrame(() => requestAnimationFrame(() => resolve()));
      }),
  );
  const orphans = await giver.evaluate((dialog) => {
    const list = dialog.querySelector('.quest-list');
    if (!list) return ['missing .quest-list'];
    const sr = list.getBoundingClientRect();
    const bad: string[] = [];
    for (const li of dialog.querySelectorAll('.quest-list > li')) {
      const titleEl = li.querySelector('.quest-title');
      const quest = li.getAttribute('aria-label') ?? titleEl?.textContent?.trim() ?? '';
      const tr = titleEl?.getBoundingClientRect();
      const titleFull =
        !!tr &&
        tr.top >= sr.top - 0.5 &&
        tr.bottom <= sr.bottom + 0.5 &&
        tr.left >= sr.left - 0.5 &&
        tr.right <= sr.right + 0.5;
      for (const btn of li.querySelectorAll('button')) {
        const br = btn.getBoundingClientRect();
        const top = Math.max(br.top, sr.top);
        const bottom = Math.min(br.bottom, sr.bottom);
        if (bottom - top <= 0.5) continue;
        const style = getComputedStyle(btn);
        const shown = style.opacity !== '0' && style.visibility !== 'hidden';
        const hit = document.elementFromPoint(br.left + br.width / 2, (top + bottom) / 2);
        const receivesPointer = !!hit && btn.contains(hit);
        if (!titleFull && (shown || receivesPointer)) {
          bad.push(quest + ' (' + btn.textContent?.trim() + ')');
        }
        if (titleFull && !shown) {
          bad.push(quest + ' action is hidden although its title is visible');
        }
      }
    }
    return bad;
  });
  expect(orphans).toEqual([]);
}

async function assertSheetLayout(
  sheet: Locator,
  expectMount: boolean,
  minOpenRows = 6,
): Promise<void> {
  const check = async () =>
    sheet.evaluate((el) => {
      const body = el.querySelector('.char-sheet-body');
      const actions = el.querySelector('.sheet-actions');
      if (!body || !actions) return { ok: false, reason: 'missing body or actions' };
      const br = body.getBoundingClientRect();
      const ar = actions.getBoundingClientRect();
      const actionsOverlapBody = Math.max(
        0,
        Math.min(br.bottom, ar.bottom) - Math.max(br.top, ar.top),
      );
      const rows = [...el.querySelectorAll('.sheet-stats > li')].map((li) => {
        const r = li.getBoundingClientRect();
        const full = r.top >= br.top - 0.5 && r.bottom <= br.bottom + 0.5;
        const visTop = Math.max(r.top, br.top);
        const visBot = Math.min(r.bottom, br.bottom);
        const hitActions =
          visBot > visTop && Math.min(visBot, ar.bottom) - Math.max(visTop, ar.top) > 0.5;
        return { label: li.getAttribute('aria-label'), full, hitActions };
      });
      const mountEl = el.querySelector('.sheet-mount');
      const mountFull = mountEl
        ? (() => {
            const mr = mountEl.getBoundingClientRect();
            return mr.top >= br.top - 0.5 && mr.bottom <= br.bottom + 0.5;
          })()
        : null;
      return {
        ok: true,
        actionsOverlapBody,
        fullRows: rows.filter((r) => r.full).length,
        hitActionsRows: rows.filter((r) => r.hitActions).length,
        mountFull,
      };
    });

  // At open (scrollTop = 0): all 6 stat rows visible, mount visible if owned, zero actions overlap.
  const openState = await check();
  expect(openState.ok).toBe(true);
  expect(openState.actionsOverlapBody).toBeLessThanOrEqual(0.5);
  expect(openState.fullRows).toBeGreaterThanOrEqual(minOpenRows);
  expect(openState.hitActionsRows).toBe(0);
  if (expectMount) expect(openState.mountFull).toBe(true);

  // Mid-scroll and bottom-scroll: Confirm/Close bar still never overlaps body or any stat row.
  for (const pos of [0.5, 1]) {
    await sheet.evaluate((el, frac) => {
      const body = el.querySelector('.char-sheet-body');
      if (body) body.scrollTop = Math.floor((body.scrollHeight - body.clientHeight) * frac);
    }, pos);
    const scrolled = await check();
    expect(scrolled.actionsOverlapBody).toBeLessThanOrEqual(0.5);
    expect(scrolled.hitActionsRows).toBe(0);
  }
}

test('M9 UI fix: quest dialog never shows an orphan action button across viewports and scroll positions', async ({
  page,
}) => {
  await start(page);
  await goTown(page);

  for (const vp of VIEWPORTS) {
    await page.setViewportSize({ width: vp.width, height: vp.height });

    for (const level of [4, 5]) {
      await setLevel(page, level);
      await talk(page);
      const giver = page.getByRole('dialog', { name: 'Elder Maren' });

      // QA's exact scroll check: scrollIntoViewIfNeeded on every quest card.
      const items = giver.locator('.quest-list > li');
      const count = await items.count();
      expect(count).toBe(6);
      for (let i = 0; i < count; i += 1) {
        await items.nth(i).scrollIntoViewIfNeeded();
        await assertNoOrphanQuestButtons(giver);
      }

      // Sweep scrollTop across the whole list.
      const maxScroll = await giver.evaluate((dialog) => {
        const list = dialog.querySelector('.quest-list');
        return list ? Math.max(0, list.scrollHeight - list.clientHeight) : 0;
      });
      for (let top = 0; top <= maxScroll; top += 24) {
        await giver.evaluate((dialog, y) => {
          const list = dialog.querySelector('.quest-list');
          if (list) list.scrollTop = y;
        }, top);
        await assertNoOrphanQuestButtons(giver);
      }

      // Partially clip the first quest's title at the top and try to click its Accept button.
      const first = items.first();
      const firstButton = first.getByRole('button', { name: 'Accept' });
      const point = await first.evaluate((li) => {
        const list = li.parentElement!;
        const title = li.querySelector('.quest-title')!;
        list.scrollTop +=
          title.getBoundingClientRect().top -
          list.getBoundingClientRect().top +
          title.getBoundingClientRect().height / 2;
        const button = li.querySelector('button')!.getBoundingClientRect();
        const sr = list.getBoundingClientRect();
        return {
          x: button.left + button.width / 2,
          y: (Math.max(button.top, sr.top) + button.bottom) / 2,
        };
      });
      await assertNoOrphanQuestButtons(giver);
      await expect(firstButton).toHaveCSS('pointer-events', 'none');
      await page.mouse.click(point.x, point.y);
      await expect(first).toHaveAttribute('data-status', 'available');
      // Even a directly delivered pointer event must not accept the quest.
      await firstButton.dispatchEvent('click', { detail: 1 });
      await expect(first).toHaveAttribute('data-status', 'available');

      // A card taller than the visible area still has a reachable action.
      await first.evaluate((li) => {
        (li as HTMLElement).style.minHeight = '900px';
        li.parentElement!.scrollTop = li.parentElement!.scrollHeight;
      });
      await first.focus();
      await firstButton.focus();
      await expect(firstButton).toHaveCSS('pointer-events', 'auto');
      await expect
        .poll(async () => {
          return first.evaluate((li) => {
            const sr = li.parentElement!.getBoundingClientRect();
            const tr = li.querySelector('.quest-title')!.getBoundingClientRect();
            return tr.top >= sr.top - 0.5 && tr.bottom <= sr.bottom + 0.5;
          });
        })
        .toBe(true);
      await first.evaluate((li) => {
        (li as HTMLElement).style.minHeight = '';
      });

      await page.keyboard.press('Escape');
      await expect(giver).toBeHidden();
    }
  }

  // Phone landscape: accept, complete, and turn in "A Steed for the Road" via keyboard.
  await page.setViewportSize({ width: 844, height: 390 });
  await talk(page);
  const giver = page.getByRole('dialog', { name: 'Elder Maren' });
  const mountRow = giver.getByRole('listitem', { name: 'A Steed for the Road' });
  await mountRow.scrollIntoViewIfNeeded();
  await assertNoOrphanQuestButtons(giver);
  await mountRow.getByRole('button', { name: 'Accept' }).click();
  await page.keyboard.press('Escape');

  await debugButton(page, 'Complete A Steed for the Road');
  await step6(page);
  await talk(page);
  await mountRow.scrollIntoViewIfNeeded();
  await assertNoOrphanQuestButtons(giver);
  const turnInBtn = mountRow.getByRole('button', { name: 'Turn in' });
  await giver.evaluate((dialog) => {
    const list = dialog.querySelector('.quest-list')!;
    list.scrollTop = 0;
    (dialog as HTMLElement).focus();
  });
  for (let i = 0; i < 20; i += 1) {
    await page.keyboard.press('Tab');
    if (await turnInBtn.evaluate((el) => el === document.activeElement)) break;
  }
  await expect(turnInBtn).toBeFocused();
  await expect(turnInBtn).toHaveCSS('pointer-events', 'auto');
  await assertNoOrphanQuestButtons(giver);
  await page.keyboard.press('Enter');
  await expect
    .poll(async () => ((await step6(page)) as unknown as { mountGrade: string | null }).mountGrade)
    .toBe('common');
  await page.keyboard.press('Escape');
});

test('M9 UI fix: character sheet shows all stat rows on open and Confirm/Close never overlaps content', async ({
  page,
}) => {
  await start(page);
  await goTown(page);
  await setLevel(page, 5);

  // 1) Without a mount on all three viewports.
  for (const vp of VIEWPORTS) {
    await page.setViewportSize({ width: vp.width, height: vp.height });
    await page.keyboard.press('KeyC');
    const sheet = page.getByRole('dialog', { name: 'Character sheet' });
    await expect(sheet).toBeVisible();
    await assertSheetLayout(sheet, false);
    await sheet.getByRole('button', { name: 'Close' }).click();
    await expect(sheet).toBeHidden();
  }

  // 2) With the longest mount line (Legendary) + a class + pending stat points.
  await debugButton(page, 'Save now');
  await expect.poll(async () => (await readSlot(page))?.version).toBe(SAVE_VERSION);
  const current = await readSlot(page);
  if (!current) throw new Error('no save');
  const legendarySave = {
    ...current.data,
    class: { id: 'warrior', rarity: 'legendary' },
    mountGrade: 'legendary',
    mounted: true,
  };
  await leaveGame(page);
  await writeSlot(page, { version: SAVE_VERSION, data: legendarySave });
  await page.goto('/?debug=1');
  await start(page);

  for (const vp of VIEWPORTS) {
    await page.setViewportSize({ width: vp.width, height: vp.height });
    await page.keyboard.press('KeyC');
    const sheet = page.getByRole('dialog', { name: 'Character sheet' });
    await expect(sheet).toBeVisible();
    await expect(sheet.locator('.sheet-mount')).toContainText('Legendary');
    await expect(sheet.locator('.sheet-mount')).toContainText('VIT +4');
    // Add a pending point to VIT to verify pending text + Confirm button work without overlap.
    await sheet.getByRole('button', { name: 'Increase VIT' }).click();
    await expect(sheet).toContainText('+1 pending');
    await assertSheetLayout(sheet, true, vp.name === 'phone-portrait' ? 4 : 6);
    if (vp.name === 'phone-landscape') {
      await sheet.getByRole('button', { name: 'Confirm' }).click();
      await expect(sheet).not.toContainText('pending');
    }
    await sheet.getByRole('button', { name: 'Close' }).click();
    await expect(sheet).toBeHidden();
  }
});
