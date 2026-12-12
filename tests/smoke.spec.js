// Fast checks that run on every pull request. They use the page's debug handle
// (window.__gb) and the same-browser test room (?mockroom), so they never touch
// the public PeerJS service.
const { test, expect } = require('@playwright/test');

const wait = (ms) => new Promise((r) => setTimeout(r, ms));

test('page loads with the main menu and no script errors', async ({ page }) => {
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto('/');
  await expect(page).toHaveTitle('Gridbound Duel');
  await expect(page.locator('#menu')).toBeVisible();
  expect(await page.evaluate(() => typeof window.__gb)).toBe('object');
  expect(errors).toEqual([]);
});

test('local match: a human vs a bot can roll and reach the move phase', async ({ page }) => {
  await page.goto('/');
  const s = await page.evaluate(async () => {
    const { Game, UI } = window.__gb;
    document.getElementById('menu').hidden = true;
    Game.start([{ kind: 'human', name: 'Ada' }, { kind: 'bot', level: 'easy' }, { kind: 'off' }, { kind: 'off' }], { map: 'm8', turnSec: 0 });
    UI.cmd({ t: 'roll' });
    for (let i = 0; i < 40 && Game.s.phase === 'roll'; i++) await new Promise((r) => setTimeout(r, 100));
    return { phase: Game.s.phase, dice: Game.s.dice, players: Game.s.players.length, hand: Game.s.players[0].hand.length };
  });
  expect(s.players).toBe(2);
  expect(s.hand).toBe(7);
  expect(s.dice).toBeGreaterThanOrEqual(1);
  expect(s.dice).toBeLessThanOrEqual(6);
  expect(s.phase).toBe('move');
});

test('online (test room): a guest joins, the match starts, and state syncs', async ({ context }) => {
  const host = await context.newPage();
  const guest = await context.newPage();
  await host.goto('/?mockroom');
  await guest.goto('/?mockroom');

  const code = await host.evaluate(async () => {
    const err = await window.__gb.Net.host('Host');
    if (err) throw new Error(err);
    return window.__gb.Net.code;
  });
  expect(code).toMatch(/^[A-Z2-9]{5}$/);

  const joinErr = await guest.evaluate((c) => window.__gb.Net.join(c, 'Guest'), code);
  expect(joinErr ?? null).toBeNull();

  await expect.poll(() => host.evaluate(() => window.__gb.Net.lobby.seats[1].k)).toBe('remote');

  await host.evaluate(async () => {
    window.__gb.Net.startHosted();
    await new Promise((r) => setTimeout(r, 300));
    window.__gb.UI.cmd({ t: 'roll' });
  });

  await expect.poll(() => guest.evaluate(() => {
    const st = window.__gb.Net.lastSt;
    return st ? `${st.ph}:${st.d}` : 'none';
  })).toMatch(/^move:[1-6]$/);

  const view = await guest.evaluate(() => window.__gb.Net.lastSt.P.map((p) => ({ name: p.n, hand: p.h ? p.h.length : null })));
  expect(view).toEqual([{ name: 'Host', hand: null }, { name: 'Guest', hand: 7 }]);
});
