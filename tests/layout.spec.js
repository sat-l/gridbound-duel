// Specs 006 (desktop layout fits one screen) and 007 (battle log as a collapsed bar).
// They check geometry in a real browser: every region and every hand card must be
// inside the viewport and the document must not scroll.
const { test, expect } = require('@playwright/test');

const REGIONS = ['board', 'turn', 'players', 'actions', 'hand', 'log'];
const BOT = { kind: 'bot', level: 'easy' };

function watchErrors(page) {
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  return errors;
}

// Start a local match from the debug handle, roll, and wait for the move phase.
async function startMatch(page, seats, { roll = true } = {}) {
  await page.evaluate(async ([seats, roll]) => {
    const { Game, UI } = window.__gb;
    document.getElementById('menu').hidden = true;
    Game.start(seats, { map: 'm8', turnSec: 45 });
    if (roll) {
      UI.cmd({ t: 'roll' });
      for (let i = 0; i < 40 && Game.s.phase === 'roll'; i++) await new Promise((r) => setTimeout(r, 100));
    }
  }, [seats, roll]);
}

// Everything the player needs, measured against the viewport.
function measure(page) {
  return page.evaluate((REGIONS) => {
    const vw = innerWidth, vh = innerHeight, de = document.documentElement;
    const inView = (el) => { const b = el.getBoundingClientRect(); return b.width > 0 && b.height > 0 && b.left >= 0 && b.top >= 0 && b.right <= vw + 0.5 && b.bottom <= vh + 0.5; };
    const q = (s) => document.querySelector(s);
    const region = (k) => q(`[data-region="${k}"]`);
    const cards = [...document.querySelectorAll('[data-region="hand"] .card')];
    const players = [...document.querySelectorAll('[data-region="players"] .pp')];
    const btn = (label) => [...document.querySelectorAll('[data-region="actions"] button')].find((b) => b.textContent.trim() === label);
    return {
      scrollH: de.scrollHeight, scrollW: de.scrollWidth, vw, vh,
      regions: Object.fromEntries(REGIONS.map((k) => [k, !!region(k)])),
      inView: {
        board: inView(q('.board-frame')),
        turn: inView(region('turn')),
        actions: ['Roll D6', 'Pass move', 'Draw card & end turn'].map((l) => !!btn(l) && inView(btn(l))),
        names: players.map((p) => inView(p.querySelector('.pp-name'))),
        hp: players.map((p) => inView(p.querySelector('.hpbar'))),
        cards: cards.map(inView),
        logBar: inView(q('#logToggle')),
      },
      cards: cards.map((c) => ({ role: c.getAttribute('role'), label: c.getAttribute('aria-label') })),
      turnText: region('turn').textContent,
      players: players.length,
    };
  }, REGIONS);
}

for (const [w, h] of [[1366, 768], [1920, 1080]]) {
  for (const n of [2, 4]) {
    test(`${w}x${h}, ${n} players: the whole table fits on one screen`, async ({ page }) => {
      const errors = watchErrors(page);
      await page.setViewportSize({ width: w, height: h });
      await page.goto('/');
      await startMatch(page, [{ kind: 'human', name: 'Ada' }, BOT, n > 2 ? BOT : { kind: 'off' }, n > 3 ? BOT : { kind: 'off' }]);
      const m = await measure(page);
      expect(m.regions).toEqual(Object.fromEntries(REGIONS.map((k) => [k, true])));
      expect(m.scrollH, 'page must not scroll vertically').toBeLessThanOrEqual(m.vh);
      expect(m.scrollW, 'page must not scroll horizontally').toBeLessThanOrEqual(m.vw);
      expect(m.inView.board).toBe(true);
      expect(m.inView.turn).toBe(true);
      expect(m.inView.actions).toEqual([true, true, true]);
      expect(m.players).toBe(n);
      expect(m.inView.names).toEqual(Array(n).fill(true));
      expect(m.inView.hp).toEqual(Array(n).fill(true));
      expect(m.cards.length).toBe(7);
      expect(m.inView.cards, 'every hand card fully on screen').toEqual(Array(7).fill(true));
      for (const c of m.cards) { expect(c.role).toBe('button'); expect(c.label).toBeTruthy(); }
      expect(m.inView.logBar).toBe(true);
      expect(m.turnText).toContain('Your turn');
      expect(m.turnText).toContain('Phase: Move');
      expect(errors).toEqual([]);
    });
  }
}

test('1366x768: a crowded card prompt (Skip in a 4-player match) does not push anything off screen', async ({ page }) => {
  await page.setViewportSize({ width: 1366, height: 768 });
  await page.goto('/');
  await startMatch(page, [{ kind: 'human', name: 'Ada' }, BOT, BOT, BOT], { roll: false });
  await page.evaluate(() => {
    const { Game, UI } = window.__gb; const me = Game.s.players[0];
    me.hand[0].type = 'skip'; me.skipNext = true; me.boost = true; me.shield = 3;
    UI.render(); UI.onCard(me.hand[0].uid);
  });
  await expect(page.locator('#actionbar button', { hasText: "Skip Squire Odo III's next turn" })).toBeVisible();
  const m = await measure(page);
  expect(m.scrollH).toBeLessThanOrEqual(m.vh);
  expect(m.inView.names).toEqual([true, true, true, true]);
  expect(m.inView.hp).toEqual([true, true, true, true]);
  expect(m.inView.cards).toEqual(Array(7).fill(true));
});

test('nothing overflows horizontally from 1280 px wide', async ({ page }) => {
  await page.goto('/');
  await startMatch(page, [{ kind: 'human', name: 'Ada' }, BOT, BOT, BOT]);
  for (const [w, h] of [[1280, 720], [1280, 800], [1440, 900], [1600, 900], [2560, 1440]]) {
    await page.setViewportSize({ width: w, height: h });
    const m = await measure(page);
    expect(m.scrollW, `${w}x${h}`).toBeLessThanOrEqual(w);
    expect(m.inView.cards, `${w}x${h}`).toEqual(Array(7).fill(true));
  }
});

test('the turn is announced once: no "Your turn" toast while the turn panel is on screen', async ({ page }) => {
  await page.setViewportSize({ width: 1366, height: 768 });
  await page.goto('/');
  await startMatch(page, [{ kind: 'human', name: 'Ada' }, BOT, { kind: 'off' }, { kind: 'off' }], { roll: false });
  await expect(page.locator('[data-region="turn"] .turnwho')).toHaveText('Your turn');
  await expect(page.locator('#toasts .toast', { hasText: 'Your turn' })).toHaveCount(0);
  await expect(page.locator('#players')).not.toContainText('Your move');
  // the old "Turn N" chip in the top bar is gone: the turn number lives in the turn panel
  await expect(page.locator('.topbar')).not.toContainText(/Turn \d/);
});

test('main menu keeps the Start match button', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByRole('button', { name: 'Start match' })).toBeVisible();
});

test('online guest at 1366x768 sees their whole hand without scrolling', async ({ context }) => {
  const host = await context.newPage();
  const guest = await context.newPage();
  await guest.setViewportSize({ width: 1366, height: 768 });
  await host.goto('/?mockroom');
  await guest.goto('/?mockroom');
  const code = await host.evaluate(async () => { const err = await window.__gb.Net.host('Host'); if (err) throw new Error(err); return window.__gb.Net.code; });
  expect(await guest.evaluate((c) => window.__gb.Net.join(c, 'Guest'), code) ?? null).toBeNull();
  await expect.poll(() => host.evaluate(() => window.__gb.Net.lobby.seats[1].k)).toBe('remote');
  await host.evaluate(() => window.__gb.Net.startHosted());
  await expect(guest.locator('[data-region="hand"] .card')).toHaveCount(7);
  const m = await measure(guest);
  expect(m.scrollH).toBeLessThanOrEqual(m.vh);
  expect(m.inView.cards).toEqual(Array(7).fill(true));
  expect(m.inView.names).toEqual([true, true]);
  await expect(guest.locator('#logCount')).not.toHaveText('0');
});

/* ---------------- spec 007: battle log ---------------- */

test('battle log is collapsed by default and shows label, count and the newest entry', async ({ page }) => {
  await page.setViewportSize({ width: 1366, height: 768 });
  await page.goto('/');
  await startMatch(page, [{ kind: 'human', name: 'Ada' }, BOT, { kind: 'off' }, { kind: 'off' }]);
  const toggle = page.locator('[data-region="log"] button#logToggle');
  await expect(toggle).toHaveAttribute('aria-expanded', 'false');
  await expect(page.locator('#log')).toBeHidden();
  await expect(toggle).toContainText('Battle log');
  const { n, last } = await page.evaluate(() => { const L = window.__gb.Game.s.log; return { n: L.length, last: L[L.length - 1].text }; });
  await expect(page.locator('#logCount')).toHaveText(String(n));
  await expect(page.locator('#logPreview')).toContainText(last);
  // the collapsed bar is one line
  const box = await toggle.boundingBox();
  expect(box.height).toBeLessThanOrEqual(48);
});

test('battle log expands and collapses by click and keyboard, and remembers the choice', async ({ page }) => {
  await page.setViewportSize({ width: 1366, height: 768 });
  await page.goto('/');
  await startMatch(page, [{ kind: 'human', name: 'Ada' }, BOT, { kind: 'off' }, { kind: 'off' }]);
  const toggle = page.locator('#logToggle');
  await toggle.click();
  await expect(toggle).toHaveAttribute('aria-expanded', 'true');
  await expect(page.locator('#log')).toBeVisible();
  // full history, newest last
  const texts = await page.locator('#log > div').allTextContents();
  const log = await page.evaluate(() => window.__gb.Game.s.log.map((l) => `T${l.t}${l.text}`));
  expect(texts).toEqual(log);
  expect(await page.evaluate(() => localStorage.getItem('gbd-logOpen'))).toBe('1');
  // expanded log sits below the game area: the page can now scroll to it
  expect(await page.evaluate(() => document.documentElement.scrollHeight > innerHeight)).toBe(true);

  // remembered across a reload
  await page.reload();
  await expect(page.locator('#logToggle')).toHaveAttribute('aria-expanded', 'true');
  await expect(page.locator('#log')).toBeVisible();

  // keyboard: Enter and Space toggle it
  await page.locator('#logToggle').focus();
  await page.keyboard.press('Enter');
  await expect(page.locator('#logToggle')).toHaveAttribute('aria-expanded', 'false');
  await expect(page.locator('#log')).toBeHidden();
  expect(await page.evaluate(() => localStorage.getItem('gbd-logOpen'))).toBe('0');
  await page.keyboard.press('Space');
  await expect(page.locator('#logToggle')).toHaveAttribute('aria-expanded', 'true');
  await page.keyboard.press('Space');
  await expect(page.locator('#logToggle')).toHaveAttribute('aria-expanded', 'false');

  // collapsed again: back to one screen
  await page.evaluate(() => window.scrollTo(0, 0));
  await startMatch(page, [{ kind: 'human', name: 'Ada' }, BOT, { kind: 'off' }, { kind: 'off' }]);
  const m = await measure(page);
  expect(m.scrollH).toBeLessThanOrEqual(m.vh);
});

test('expanded battle log follows new entries only when already scrolled to the bottom', async ({ page }) => {
  await page.setViewportSize({ width: 1366, height: 768 });
  await page.goto('/');
  await startMatch(page, [{ kind: 'human', name: 'Ada' }, BOT, { kind: 'off' }, { kind: 'off' }], { roll: false });
  await page.locator('#logToggle').click();
  const atBottom = () => page.evaluate(() => { const e = document.getElementById('log'); return e.scrollHeight - e.scrollTop - e.clientHeight < 2; });
  await page.evaluate(() => { for (let i = 0; i < 60; i++) window.__gb.Game.log(`Filler entry ${i}`); });
  expect(await page.evaluate(() => { const e = document.getElementById('log'); return e.scrollHeight > e.clientHeight; })).toBe(true);
  expect(await atBottom()).toBe(true);
  await expect(page.locator('#log > div').last()).toContainText('Filler entry 59');

  // the player scrolls up to read: a new entry must not yank them down
  await page.evaluate(() => { document.getElementById('log').scrollTop = 0; });
  await page.evaluate(() => window.__gb.Game.log('Something new'));
  expect(await page.evaluate(() => document.getElementById('log').scrollTop)).toBe(0);
  await expect(page.locator('#log > div').last()).toContainText('Something new');
  await expect(page.locator('#logPreview')).toContainText('Something new');

  // back at the bottom: follows again
  await page.evaluate(() => { const e = document.getElementById('log'); e.scrollTop = e.scrollHeight; });
  await page.evaluate(() => window.__gb.Game.log('Even newer'));
  expect(await atBottom()).toBe(true);
});
