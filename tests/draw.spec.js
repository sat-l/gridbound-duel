// Spec 009: show the drawn card, then fly it into the hand.
// Everything random is pinned through window.__gb: the drawer's hand, the top of their deck and the turn phase are
// set before the draw, so the card that is drawn (and where it must land) is always known.
const { test, expect } = require('@playwright/test');

const BOT = { kind: 'bot', level: 'easy' };
const HUMAN = { kind: 'human', name: 'Ana' };
const NAMES = ['Melee Attack', 'Ranged Attack', 'Heal', 'Block', 'Destroy Block', 'Radius Attack', 'Shield', 'Reflect', 'Revive', 'Skip', 'Health Upgrade', 'Booster'];

function watchErrors(page) {
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  return errors;
}

// Record every draw-reveal overlay the page ever shows: whether it holds a card face or a card back, and its text.
async function watchReveals(page) {
  await page.evaluate(() => {
    window.__reveals = [];
    const seen = new Set();
    const look = () => document.querySelectorAll('[data-region="draw-reveal"]').forEach((el) => {
      if (seen.has(el)) return; seen.add(el);
      const b = el.getBoundingClientRect();
      window.__reveals.push({ face: !!el.querySelector('.card'), back: !!el.querySelector('.bigback'), text: el.textContent, cx: b.left + b.width / 2, cy: b.top + b.height / 2 });
    });
    new MutationObserver(look).observe(document.body, { childList: true, subtree: true });
  });
}

async function startLocal(page, seats) {
  await page.evaluate((seats) => {
    const { Game } = window.__gb;
    document.getElementById('menu').hidden = true;
    Game.start(seats, { map: 'm8', turnSec: 0 });
  }, seats);
}

// Put player `pid` at the end of their turn (card played, about to draw) with six known cards and a known card on top
// of the deck. Returns nothing; the drawn card will be a level 2 Shield with uid 9001.
async function readyToDraw(page, pid) {
  await page.evaluate((pid) => {
    const { Game, UI } = window.__gb; const s = Game.s; const p = s.players[pid];
    s.turn = pid; s.rolled = s.moved = s.cardPlayed = true; s.drawn = false; s.phase = 'draw'; s.dice = null; s.routes = null;
    const types = ['attack', 'ranged', 'heal', 'block', 'radius', 'destroy'];
    p.hand = types.map((type, i) => ({ uid: 8000 + i, type, level: 1 }));
    p.deck.push({ uid: 9001, type: 'shield', level: 2 });
    UI.ui.curtain = false; UI.render();
  }, pid);
}

async function boardRect(page) {
  return page.evaluate(() => { const b = document.querySelector('.board-frame').getBoundingClientRect(); return { l: b.left, r: b.right, t: b.top, b: b.bottom }; });
}

for (const [w, h, label, phone] of [[1366, 768, 'desktop', false], [390, 664, 'phone', true]]) {
  test.describe(label, () => {
    test.use(phone ? { viewport: { width: w, height: h }, isMobile: true, hasTouch: true } : { viewport: { width: w, height: h } });

    test('a human draw shows the card big over the board, then it lands in the hand', async ({ page }) => {
      const errors = watchErrors(page);
      await page.goto('/');
      await startLocal(page, [HUMAN, BOT]);
      await readyToDraw(page, 0);
      await watchReveals(page);
      const board = await boardRect(page);
      const t0 = Date.now();
      await page.getByRole('button', { name: 'Draw card & end turn' }).click();

      const reveal = page.locator('[data-region="draw-reveal"]');
      await expect(reveal).toBeVisible();
      await expect(reveal).toContainText('Shield');
      // centred over the board and enlarged compared with a card in the hand
      const r = await reveal.locator('.card').boundingBox();
      const cx = r.x + r.width / 2, cy = r.y + r.height / 2;
      expect(cx).toBeGreaterThan(board.l); expect(cx).toBeLessThan(board.r);
      expect(cy).toBeGreaterThan(board.t); expect(cy).toBeLessThan(board.b);
      expect(Math.abs(cx - (board.l + board.r) / 2)).toBeLessThan(30);
      const handCard = await page.locator('#hand .card').first().boundingBox();
      expect(r.width).toBeGreaterThan(handCard.width);
      // the new card's slot is held empty while the card is still in the air
      await expect(page.locator('#hand .card[data-uid="9001"]')).toHaveClass(/landing/);
      // no scrollbar or layout jump while it shows
      const sw = await page.evaluate(() => [document.documentElement.scrollWidth, innerWidth]);
      expect(sw[0]).toBeLessThanOrEqual(sw[1]);

      // it stays up for a moment, then lands: overlay gone in under ~1.5 s, card visible in its slot
      await expect(reveal).toHaveCount(0, { timeout: 2000 });
      const took = Date.now() - t0;
      expect(took).toBeLessThan(1900);
      expect(took).toBeGreaterThan(700);
      const card = page.locator('#hand .card[data-uid="9001"]');
      await expect(card).toHaveAttribute('aria-label', 'Shield II');
      await expect(card).toHaveAttribute('role', 'button');
      await expect(card).not.toHaveClass(/landing/);
      await expect(card).toBeVisible();
      // it landed where the player can see it: inside the hand strip (phones scroll the strip sideways to it)
      const inStrip = await page.evaluate(() => {
        const c = document.querySelector('#hand .card[data-uid="9001"]').getBoundingClientRect();
        const hnd = document.getElementById('hand').getBoundingClientRect();
        return c.left >= hnd.left - 1 && c.right <= hnd.right + 1 && c.right <= innerWidth + 1;
      });
      expect(inStrip).toBe(true);
      // the turn passed on right after the animation
      await expect.poll(() => page.evaluate(() => window.__gb.Game.s.turn)).toBe(1);
      const seen = await page.evaluate(() => window.__reveals);
      expect(seen.length).toBe(1);
      expect(seen[0].face).toBe(true);
      expect(errors).toEqual([]);
    });
  });
}

test('a bot draw only ever shows a card back, flying to the bot', async ({ page }) => {
  const errors = watchErrors(page);
  await page.goto('/');
  await startLocal(page, [HUMAN, BOT]);
  await page.evaluate(() => { window.__gb.Game.s.players[1].kind = 'bot'; });
  await readyToDraw(page, 1);
  await watchReveals(page);
  await page.evaluate(() => window.__gb.Game.draw(1));
  await expect(page.locator('[data-region="draw-reveal"]')).toHaveCount(0, { timeout: 2000 });
  const seen = await page.evaluate(() => window.__reveals);
  expect(seen.length).toBe(1);
  expect(seen[0].face).toBe(false);
  expect(seen[0].back).toBe(true);
  for (const n of NAMES) expect(seen[0].text).not.toContain(n);
  // the human's hand never showed the bot's card
  await expect(page.locator('#hand .card[data-uid="9001"]')).toHaveCount(0);
  expect(errors).toEqual([]);
});

test('reduced motion: no flight, the new card is highlighted in the hand instead', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('/');
  await startLocal(page, [HUMAN, BOT]);
  await readyToDraw(page, 0);
  await watchReveals(page);
  await page.getByRole('button', { name: 'Draw card & end turn' }).click();
  const card = page.locator('#hand .card[data-uid="9001"]');
  await expect(card).toHaveClass(/fresh-card/);
  await expect(card).not.toHaveClass(/landing/);
  await expect(card).toHaveClass(/fresh-card/);
  await expect(card).not.toHaveClass(/fresh-card/, { timeout: 3000 });
  expect(await page.evaluate(() => window.__reveals.length)).toBe(0);
});

test('online: a joiner sees their own draw face up and the host\'s as a card back; the host sees the joiner\'s as a back', async ({ context }) => {
  const host = await context.newPage();
  const guest = await context.newPage();
  const errors = [...[host, guest].map(watchErrors)];
  await host.goto('/?mockroom');
  await guest.goto('/?mockroom');
  const code = await host.evaluate(async () => { const err = await window.__gb.Net.host('Host'); if (err) throw new Error(err); return window.__gb.Net.code; });
  expect(await guest.evaluate((c) => window.__gb.Net.join(c, 'Guest'), code) ?? null).toBeNull();
  await expect.poll(() => host.evaluate(() => window.__gb.Net.lobby.seats[1].k)).toBe('remote');
  await host.evaluate(() => { window.__gb.Net.startHosted(); document.getElementById('menu').hidden = true; });
  await expect(guest.locator('[data-region="hand"] .card')).toHaveCount(7);
  await watchReveals(host);
  await watchReveals(guest);

  // the guest draws
  await readyToDraw(host, 1);
  await expect.poll(() => guest.evaluate(() => window.__gb.Game.s.phase + ':' + window.__gb.Game.s.turn)).toBe('draw:1');
  await guest.getByRole('button', { name: 'Draw card & end turn' }).click();
  await expect(guest.locator('[data-region="draw-reveal"]')).toContainText('Shield');
  await expect(guest.locator('#hand .card[data-uid="9001"]')).toHaveAttribute('aria-label', 'Shield II');
  await expect(guest.locator('[data-region="draw-reveal"]')).toHaveCount(0, { timeout: 2500 });
  await expect(host.locator('[data-region="draw-reveal"]')).toHaveCount(0, { timeout: 2500 });
  let g = await guest.evaluate(() => window.__reveals);
  let hs = await host.evaluate(() => window.__reveals);
  expect(g.map((x) => x.face)).toEqual([true]);
  expect(hs.map((x) => x.back)).toEqual([true]);
  for (const n of NAMES) expect(hs[0].text).not.toContain(n);

  // the host draws: the guest only sees a back, and the streamed state never names the card
  await readyToDraw(host, 0);
  await host.evaluate(() => { const p = window.__gb.Game.s.players[0]; p.deck.splice(p.deck.length - 1, 1); p.deck.push({ uid: 9002, type: 'heal', level: 3 }); });
  await host.getByRole('button', { name: 'Draw card & end turn' }).click();
  await expect(host.locator('[data-region="draw-reveal"]')).toContainText('Heal');
  await expect.poll(() => guest.evaluate(() => window.__reveals.length)).toBe(2);
  await expect(guest.locator('[data-region="draw-reveal"]')).toHaveCount(0, { timeout: 2500 });
  g = await guest.evaluate(() => window.__reveals);
  expect(g[1].face).toBe(false);
  expect(g[1].back).toBe(true);
  for (const n of NAMES) expect(g[1].text).not.toContain(n);
  const leaked = await guest.evaluate(() => JSON.stringify(window.__gb.Net.lastSt));
  expect(leaked).not.toContain('9002');
  expect(errors.flat()).toEqual([]);
});
