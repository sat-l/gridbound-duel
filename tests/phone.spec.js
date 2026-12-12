// Spec 008: phone layout, play without scrolling.
// Geometry is measured in a real browser with phone emulation (touch, mobile viewport):
// the board, the turn strip, the three turn buttons and the hand must be on the first screen together,
// with readable text and big enough tap targets.
const { test, expect } = require('@playwright/test');

const BOT = { kind: 'bot', level: 'easy' };
const PHONES = [[390, 664, 'iPhone 13'], [412, 839, 'Pixel 7']];
const LABELS = ['Roll D6', 'Pass move', 'Draw card & end turn'];

function watchErrors(page) {
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  return errors;
}

async function startMatch(page, seats, { map = 'm8', roll = true } = {}) {
  await page.evaluate(async ([seats, map, roll]) => {
    const { Game, UI } = window.__gb;
    document.getElementById('menu').hidden = true;
    Game.start(seats, { map, turnSec: 45 });
    if (roll) {
      UI.cmd({ t: 'roll' });
      for (let i = 0; i < 40 && Game.s.phase === 'roll'; i++) await new Promise((r) => setTimeout(r, 100));
    }
  }, [seats, map, roll]);
}

// Put the local player in the card phase with a known hand.
async function cardPhase(page, types) {
  await page.evaluate((types) => {
    const { Game, UI } = window.__gb; const s = Game.s; const me = s.players[0];
    s.rolled = true; s.moved = true; s.phase = 'card'; s.dice = null; s.routes = null;
    s.walls.add('3,3'); s.walls.add('4,4');
    me.hand.forEach((c, i) => { c.type = types[i % types.length]; c.level = ['skip', 'booster', 'reflect', 'revive', 'upgrade'].includes(c.type) ? 0 : 2; });
    UI.ui.sel = null; UI.render();
  }, types);
}

function measure(page) {
  return page.evaluate((LABELS) => {
    const vw = innerWidth, vh = innerHeight;
    const r = (el) => { const b = el.getBoundingClientRect(); return { t: b.top, b: b.bottom, l: b.left, r: b.right, w: b.width, h: b.height }; };
    const inView = (el) => { const b = el.getBoundingClientRect(); return b.width > 0 && b.height > 0 && b.left >= 0 && b.top >= 0 && b.right <= vw + 0.5 && b.bottom <= vh + 0.5; };
    const q = (s) => document.querySelector(s);
    const region = (k) => q(`[data-region="${k}"]`);
    const players = [...document.querySelectorAll('[data-region="players"] .pp')];
    const cards = [...document.querySelectorAll('[data-region="hand"] .card')];
    const btn = (label) => [...document.querySelectorAll('[data-region="actions"] button')].find((b) => b.textContent.trim() === label);
    // every bit of visible text in the game area and its rendered font size (board coordinate labels exempt)
    const texts = [];
    const walker = document.createTreeWalker(q('.app'), NodeFilter.SHOW_TEXT);
    while (walker.nextNode()) {
      const t = walker.currentNode; if (!t.textContent.trim()) continue;
      const el = t.parentElement; if (el.closest('.lbl-cols,.lbl-rows,.coord')) continue;
      if (!el.getClientRects().length) continue;
      let hidden = false; for (let a = el; a; a = a.parentElement) { const c = getComputedStyle(a); if (c.display === 'none' || c.visibility === 'hidden') { hidden = true; break; } }
      if (hidden) continue;
      let fs = parseFloat(getComputedStyle(el).fontSize);
      if (fs === 0) fs = parseFloat(getComputedStyle(el, '::after').fontSize);   // HP text shown in a short form via ::after
      texts.push({ text: t.textContent.trim().slice(0, 30), fs, cls: el.className });
    }
    const buttons = [...document.querySelectorAll('.app button')].filter((b) => b.getClientRects().length && b.getBoundingClientRect().bottom <= vh)
      .map((b) => ({ name: (b.getAttribute('aria-label') || b.textContent).trim(), w: b.getBoundingClientRect().width, h: b.getBoundingClientRect().height, fs: parseFloat(getComputedStyle(b).fontSize) }));
    const tiles = [...document.querySelectorAll('#board .tile')].map((t) => r(t));
    return {
      vw, vh, scrollW: document.documentElement.scrollWidth,
      topbar: r(q('.topbar')),
      frame: r(q('.board-frame')), frameIn: inView(q('.board-frame')),
      tileMin: Math.min(...tiles.map((t) => Math.min(t.w, t.h))),
      turnIn: inView(region('turn')), turnText: region('turn').textContent,
      actionsIn: LABELS.map((l) => !!btn(l) && inView(btn(l))),
      players: players.map((p) => ({ name: inView(p.querySelector('.pp-name')), hp: inView(p.querySelector('.hpbar')) })),
      hand: r(region('hand')),
      cards: cards.map((c) => ({ top: c.getBoundingClientRect().top, nameBottom: c.querySelector('.cn').getBoundingClientRect().bottom, nameFs: parseFloat(getComputedStyle(c.querySelector('.cn')).fontSize), role: c.getAttribute('role'), label: c.getAttribute('aria-label') })),
      texts, buttons,
      regions: ['board', 'turn', 'players', 'actions', 'hand', 'log'].map((k) => !!region(k)),
    };
  }, LABELS);
}

for (const [w, h, phone] of PHONES) {
  test.describe(`${phone} ${w}x${h}`, () => {
    test.use({ viewport: { width: w, height: h }, isMobile: true, hasTouch: true });

    for (const n of [2, 4]) {
      test(`${n} players: board, turn strip, turn buttons and hand are on the first screen`, async ({ page }) => {
        const errors = watchErrors(page);
        await page.goto('/');
        await startMatch(page, [{ kind: 'human', name: 'Ada' }, BOT, n > 2 ? BOT : { kind: 'off' }, n > 3 ? BOT : { kind: 'off' }]);
        const m = await measure(page);
        expect(m.regions).toEqual([true, true, true, true, true, true]);
        expect(m.scrollW, 'no sideways page scroll').toBeLessThanOrEqual(w);
        expect(m.topbar.h, 'top bar is one row').toBeLessThanOrEqual(48);
        expect(m.frameIn, 'whole board on screen').toBe(true);
        expect(m.tileMin, '8x8 tiles at least 40 px').toBeGreaterThanOrEqual(40);
        expect(m.turnIn).toBe(true);
        expect(m.turnText).toContain('Your turn');
        expect(m.turnText).toContain('Phase: Move');
        expect(m.players).toEqual(Array(n).fill({ name: true, hp: true }));
        expect(m.actionsIn).toEqual([true, true, true]);
        // hand: every card's top edge and name row inside the screen (the strip may scroll sideways)
        expect(m.hand.t).toBeGreaterThanOrEqual(0);
        expect(m.cards.length).toBe(7);
        for (const c of m.cards) {
          expect(c.top).toBeGreaterThanOrEqual(0);
          expect(c.nameBottom).toBeLessThanOrEqual(h);
          expect(c.nameFs).toBeGreaterThanOrEqual(13);
          expect(c.role).toBe('button');
          expect(c.label).toBeTruthy();
        }
        // readable text, big enough tap targets
        const small = m.texts.filter((t) => t.fs < 12);
        expect(small, 'no text under 12 px').toEqual([]);
        for (const b of m.buttons) {
          expect(b.w, `${b.name} width`).toBeGreaterThanOrEqual(40);
          expect(b.h, `${b.name} height`).toBeGreaterThanOrEqual(40);
          expect(b.fs, `${b.name} font`).toBeGreaterThanOrEqual(13);
        }
        // accessible names of the turn buttons stay exact
        for (const l of LABELS) await expect(page.getByRole('button', { name: l, exact: true })).toBeVisible();
        expect(errors).toEqual([]);
      });
    }

    // Every card type at every level it exists in, with three enemies in range and line of sight (the most target
    // buttons), plain and boosted: the sheet shows the full description and never covers any part of the board.
    test('every card opens its full description in a bottom sheet that never covers the board', async ({ page }) => {
      test.setTimeout(90_000);
      const errors = watchErrors(page);
      await page.goto('/');
      await startMatch(page, [{ kind: 'human', name: 'Ada' }, BOT, BOT, BOT], { roll: false });
      const combos = await page.evaluate(() => {
        const { Cards } = window.__gb; const seen = new Set(); const out = [];
        for (const [t, l] of Cards.LIST) { const k = t + l; if (!seen.has(k)) { seen.add(k); out.push([t, l]); } }
        return out;
      });
      expect(combos.length).toBeGreaterThanOrEqual(20);
      const before = await page.locator('.board-frame').boundingBox();
      for (const boost of [false, true]) {
        for (const [type, level] of combos) {
          const what = `${type} ${level}${boost ? ' boosted' : ''}`;
          const desc = await page.evaluate(([type, level, boost]) => {
            const { Game, UI, Cards } = window.__gb; const s = Game.s; const [me, ...en] = s.players;
            s.rolled = true; s.moved = true; s.phase = 'card'; s.cardPlayed = false; s.dice = null; s.routes = null;
            s.walls.clear(); s.walls.add('5,5'); s.walls.add('6,6');
            me.x = 0; me.y = 0; [[1, 1], [2, 0], [0, 2]].forEach(([x, y], i) => { en[i].x = x; en[i].y = y; en[i].alive = true; });
            me.boost = boost; me.hand[0] = { uid: me.hand[0].uid, type, level };
            UI.ui.sel = null; UI.ui.draft = []; UI.render();
            return Cards.DEFS[type].desc(level);
          }, [type, level, boost]);
          await page.locator('[data-region="hand"] .card').first().tap();
          const info = page.locator('#cardInfo');
          await expect(info, what).toBeVisible();
          await expect(info, what).toContainText(desc);
          await page.waitForTimeout(250);   // the sheet slides in
          const sheet = await page.locator('.hand-side').boundingBox();
          const board = await page.locator('.board-frame').boundingBox();
          const strip = await page.locator('[data-region="players"]').boundingBox();
          expect(board.y, `${what}: board stays below the turn strip`).toBeGreaterThanOrEqual(strip.y + strip.height);
          expect(board.y + board.height, `${what}: board on screen`).toBeLessThanOrEqual(h);
          expect(sheet.y, `${what}: sheet stays below the board`).toBeGreaterThanOrEqual(board.y + board.height - 0.5);
          expect(sheet.y + sheet.height, what).toBeLessThanOrEqual(h + 0.5);
          expect(parseFloat(await info.locator('.ci-desc').evaluate((e) => getComputedStyle(e).fontSize))).toBeGreaterThanOrEqual(12);
          for (const b of await page.locator('#actionbar button').all()) {
            const bb = await b.boundingBox();
            expect(bb.height, `${what}: button height`).toBeGreaterThanOrEqual(40);
            expect(bb.y + bb.height, `${what}: button on screen`).toBeLessThanOrEqual(h + 0.5);
          }
          await page.locator('#actionbar button', { hasText: 'Cancel' }).tap();
          await expect(info, what).toBeHidden();
          const after = await page.locator('.board-frame').boundingBox();
          expect(after, `${what}: board back to full size after closing`).toEqual(before);
        }
      }
      expect(errors).toEqual([]);
    });

    test('short cards open their sheet without shrinking the board', async ({ page }) => {
      await page.goto('/');
      await startMatch(page, [{ kind: 'human', name: 'Ada' }, BOT, { kind: 'off' }, { kind: 'off' }], { roll: false });
      await cardPhase(page, ['heal', 'shield']);
      const before = await page.locator('.board-frame').boundingBox();
      for (const i of [0, 1]) {
        await page.locator('[data-region="hand"] .card').nth(i).tap();
        await expect(page.locator('#cardInfo')).toBeVisible();
        expect(await page.locator('.board-frame').boundingBox()).toEqual(before);
        await page.locator('#actionbar button', { hasText: 'Cancel' }).tap();
      }
    });

    test('a Block card can be played from the sheet by tapping tiles', async ({ page }) => {
      const errors = watchErrors(page);
      await page.goto('/');
      await startMatch(page, [{ kind: 'human', name: 'Ada' }, BOT, BOT, BOT], { roll: false });
      await cardPhase(page, ['block']);
      await page.locator('[data-region="hand"] .card').first().tap();
      const free = await page.evaluate(() => { const { Board, Game } = window.__gb; return Board.validWallTiles(Game.s, []).slice(0, 2); });
      for (const k of free) await page.locator(`#board .tile[data-k="${k}"]`).tap();
      await page.locator('#actionbar button', { hasText: 'Build 2 walls' }).tap();
      await expect.poll(() => page.evaluate(() => window.__gb.Game.s.cardPlayed)).toBe(true);
      await expect(page.locator('#cardInfo')).toBeHidden();
      expect(errors).toEqual([]);
    });

    test('off turn, tapping a card shows its description read-only, and it can be closed', async ({ page }) => {
      await page.goto('/');
      await startMatch(page, [{ kind: 'human', name: 'Ada' }, BOT, { kind: 'off' }, { kind: 'off' }], { roll: false });
      await page.evaluate(() => { const { Game, UI } = window.__gb; Game.s.turn = 1; Game.s.players[0].hand[0].type = 'heal'; Game.s.players[0].hand[0].level = 2; UI.render(); });
      await page.locator('[data-region="hand"] .card').first().tap();
      await expect(page.locator('#cardInfo')).toContainText('Restore 2 HP');
      await expect(page.locator('#actionbar button')).toHaveCount(0);   // nothing to play
      await page.getByRole('button', { name: 'Close card details' }).tap();
      await expect(page.locator('#cardInfo')).toBeHidden();
    });

    test('Details expands the secondary info and collapses again', async ({ page }) => {
      await page.goto('/');
      await startMatch(page, [{ kind: 'human', name: 'Ada' }, BOT, BOT, { kind: 'off' }]);
      const details = page.getByRole('button', { name: 'Details' });
      for (const sel of ['#netText', '#playersChip', '.steps', '.order', '.pp-meta']) await expect(page.locator(sel).first()).toBeHidden();
      await details.tap();
      await expect(details).toHaveAttribute('aria-expanded', 'true');
      await expect(page.locator('#netText')).toHaveText('Offline');
      await expect(page.locator('#playersChip')).toHaveText('3');
      for (const sel of ['.steps', '.order', '.pp-meta']) await expect(page.locator(sel).first()).toBeVisible();
      await expect(page.locator('.pp-meta').first()).toContainText('Deck');
      await details.tap();
      await expect(details).toHaveAttribute('aria-expanded', 'false');
      await expect(page.locator('.steps')).toBeHidden();
      const m = await measure(page);
      expect(m.frameIn).toBe(true);
      expect(m.actionsIn).toEqual([true, true, true]);
    });

    test('no "Your turn" toast; other notices sit over the board, clear of the title and buttons', async ({ page }) => {
      await page.goto('/');
      await startMatch(page, [{ kind: 'human', name: 'Ada' }, BOT, { kind: 'off' }, { kind: 'off' }], { roll: false });
      await expect(page.locator('[data-region="turn"] .turnwho')).toHaveText('Your turn');
      await expect(page.locator('#toasts .toast', { hasText: 'Your turn' })).toHaveCount(0);
      await page.evaluate(() => window.__gb.UI.toast('You cannot build there: it is occupied or would trap a player.', 'warn'));
      const toast = await page.locator('#toasts .toast').last().boundingBox();
      const overlaps = (a, b) => a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;
      expect(overlaps(toast, await page.locator('.brand').boundingBox()), 'toast covers the title').toBe(false);
      for (const b of await page.locator('.app button').all()) {
        if (!(await b.isVisible())) continue;
        expect(overlaps(toast, await b.boundingBox()), `toast covers ${await b.textContent()}`).toBe(false);
      }
    });

    test('10x10 map: the whole board still fits, tiles shrink', async ({ page }) => {
      await page.goto('/');
      await startMatch(page, [{ kind: 'human', name: 'Ada' }, BOT, BOT, BOT], { map: 'f10' });
      const m = await measure(page);
      expect(m.frameIn).toBe(true);
      expect(m.actionsIn).toEqual([true, true, true]);
      expect(m.tileMin).toBeGreaterThanOrEqual(30);
      for (const c of m.cards) expect(c.nameBottom).toBeLessThanOrEqual(h);
    });
  });
}

test.describe('phone, online guest', () => {
  test('a joiner on a phone sees the board, buttons and their own hand on one screen', async ({ browser }) => {
    const ctx = await browser.newContext({ viewport: { width: 390, height: 664 }, isMobile: true, hasTouch: true });
    const host = await ctx.newPage();
    const guest = await ctx.newPage();
    await host.goto('/?mockroom');
    await guest.goto('/?mockroom');
    const code = await host.evaluate(async () => { const err = await window.__gb.Net.host('Host'); if (err) throw new Error(err); return window.__gb.Net.code; });
    expect(await guest.evaluate((c) => window.__gb.Net.join(c, 'Guest'), code) ?? null).toBeNull();
    await expect.poll(() => host.evaluate(() => window.__gb.Net.lobby.seats[1].k)).toBe('remote');
    await host.evaluate(() => window.__gb.Net.startHosted());
    await expect(guest.locator('[data-region="hand"] .card')).toHaveCount(7);
    const m = await measure(guest);
    expect(m.frameIn).toBe(true);
    expect(m.actionsIn).toEqual([true, true, true]);
    expect(m.players).toEqual([{ name: true, hp: true }, { name: true, hp: true }]);
    for (const c of m.cards) { expect(c.top).toBeGreaterThanOrEqual(0); expect(c.nameBottom).toBeLessThanOrEqual(664); }
    await ctx.close();
  });
});

test.describe('phone landscape 844x390', () => {
  test.use({ viewport: { width: 844, height: 390 }, isMobile: true, hasTouch: true });
  test('playable: no sideways overflow and every control reachable by scrolling', async ({ page }) => {
    const errors = watchErrors(page);
    await page.goto('/');
    await startMatch(page, [{ kind: 'human', name: 'Ada' }, BOT, BOT, BOT]);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(844);
    for (const l of LABELS) {
      const b = page.getByRole('button', { name: l, exact: true });
      await b.scrollIntoViewIfNeeded();
      await expect(b).toBeInViewport();
    }
    const card = page.locator('[data-region="hand"] .card').first();
    await card.scrollIntoViewIfNeeded();
    await expect(card).toBeInViewport();
    expect(errors).toEqual([]);
  });
});
