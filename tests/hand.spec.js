// The hand: a fan on desktop, a two-row grid on phones. All 7 cards are visible at once, nothing scrolls sideways.
const { test, expect, devices } = require('@playwright/test');

async function startMatch(page) {
  await page.evaluate(async () => {
    const { Game, UI } = window.__gb;
    document.getElementById('menu').hidden = true;
    Game.start([{ kind: 'human', name: 'Ada' }, { kind: 'bot', level: 'easy' }], { map: 'm8', turnSec: 0 });
    UI.cmd({ t: 'roll' });
    for (let i = 0; i < 40 && Game.s.phase === 'roll'; i++) await new Promise((r) => setTimeout(r, 100));
  });
  await page.waitForTimeout(500);
}
const cardBoxes = (page) => page.evaluate(() => {
  const vw = innerWidth, vh = innerHeight;
  const hand = document.getElementById('hand');
  return {
    vw, vh, handScroll: hand.scrollWidth - hand.clientWidth,
    region: document.querySelector('[data-region="hand"]').getBoundingClientRect().height,
    cards: [...hand.querySelectorAll('.card')].map((c) => { const r = c.getBoundingClientRect(); return { l: r.left, r: r.right, t: r.top, b: r.bottom, h: c.offsetHeight }; }),
  };
});

test('desktop: the hand is a fan of 7 overlapping cards, all on screen, and a hovered card lifts on top', async ({ page }) => {
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.setViewportSize({ width: 1366, height: 768 });
  await page.goto('/');
  await startMatch(page);
  const m = await cardBoxes(page);
  expect(m.cards.length).toBe(7);
  for (const c of m.cards) { expect(c.l).toBeGreaterThanOrEqual(0); expect(c.t).toBeGreaterThanOrEqual(0); expect(c.r).toBeLessThanOrEqual(m.vw); expect(c.b).toBeLessThanOrEqual(m.vh); }
  for (let i = 1; i < 7; i++) expect(m.cards[i].l, `card ${i} overlaps the one before`).toBeLessThan(m.cards[i - 1].r);
  expect(m.handScroll, 'no sideways scrolling').toBeLessThanOrEqual(0);
  expect(m.region, 'the hand row is shorter than a full-size card row').toBeLessThan(180);
  // outer cards tilt, the middle one does not
  const tilt = await page.evaluate(() => [...document.querySelectorAll('#hand .card')].map((c) => getComputedStyle(c).getPropertyValue('--fi').trim()));
  expect(tilt).toEqual(['-3.00', '-2.00', '-1.00', '0.00', '1.00', '2.00', '3.00']);
  const card = page.locator('#hand .card').nth(1);
  const before = await card.boundingBox();
  await card.hover();
  await page.waitForTimeout(300);
  const after = await card.boundingBox();
  expect(after.y).toBeLessThan(before.y - 20);
  expect(await card.evaluate((c) => getComputedStyle(c).zIndex)).toBe('5');
  expect(errors).toEqual([]);
});

for (const [name, dev] of [['iPhone 13 390x664', { ...devices['iPhone 13'], viewport: { width: 390, height: 664 } }], ['Pixel 7', devices['Pixel 7']]]) {
  test(`${name}: all 7 cards show in a two-row grid with no sideways scrolling`, async ({ browser }) => {
    const { defaultBrowserType, ...opts } = dev;
    const ctx = await browser.newContext(opts);
    const page = await ctx.newPage();
    await page.goto('/');
    await startMatch(page);
    const m = await cardBoxes(page);
    expect(m.cards.length).toBe(7);
    expect(m.handScroll).toBeLessThanOrEqual(0);
    const rows = [...new Set(m.cards.map((c) => Math.round(c.t)))];
    expect(rows.length).toBe(2);
    expect(m.cards.filter((c) => Math.round(c.t) === rows[0]).length).toBe(4);
    for (const c of m.cards) { expect(c.l).toBeGreaterThanOrEqual(0); expect(c.r).toBeLessThanOrEqual(m.vw); expect(c.b).toBeLessThanOrEqual(m.vh); expect(c.h).toBeGreaterThanOrEqual(36); }
    // the level shows as pips: lv 2 = two dots, a special card = a star
    await page.evaluate(() => { const { Game, UI } = window.__gb; const h = Game.s.players[0].hand; h[0].type = 'heal'; h[0].level = 2; h[1].type = 'skip'; h[1].level = 0; UI.render(); });
    expect(await page.locator('#hand .card').nth(0).getAttribute('data-lv')).toBe('2');
    expect(await page.locator('#hand .card').nth(1).evaluate((c) => getComputedStyle(c, '::before').clipPath)).toContain('polygon');
    await ctx.close();
  });
}
