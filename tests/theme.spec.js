// Spec 011: the Arcade theme is the default, Classic stays available from a labelled control in the main menu,
// the choice is remembered in localStorage, switching never moves the layout, and Arcade text meets WCAG AA.
const { test, expect, devices } = require('@playwright/test');

const ARCADE_PANEL = '#30288f';   // --panel in each theme (see :root in index.html)
const CLASSIC_PANEL = '#22170f';

function watchErrors(page) {
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  return errors;
}
const themeOf = (page) => page.evaluate(() => ({
  attr: document.documentElement.dataset.theme,
  panel: getComputedStyle(document.documentElement).getPropertyValue('--panel').trim(),
  stored: localStorage.getItem('gbd-theme'),
}));

async function startMatch(page, n = 4) {
  await page.evaluate(async (n) => {
    const { Game, UI } = window.__gb;
    document.getElementById('menu').hidden = true;
    const seats = [{ kind: 'human', name: 'Ada' }, ...Array.from({ length: 3 }, () => ({ kind: 'bot', level: 'easy' }))].map((s, i) => (i < n ? s : { kind: 'off' }));
    Game.start(seats, { map: 'f8', turnSec: 0 });
    UI.cmd({ t: 'roll' });
    for (let i = 0; i < 40 && Game.s.phase === 'roll'; i++) await new Promise((r) => setTimeout(r, 100));
  }, n);
  await page.waitForTimeout(1300);   // dice settle
}

test('first visit gets Arcade; the menu switch picks Classic and the choice survives a reload', async ({ page }) => {
  const errors = watchErrors(page);
  await page.goto('/');
  expect(await themeOf(page)).toEqual({ attr: 'arcade', panel: ARCADE_PANEL, stored: null });

  const pick = page.getByLabel('Theme');   // a labelled control in the main menu
  await expect(pick).toBeVisible();
  await expect(page.locator('#menu')).toContainText('Theme');
  await expect(pick).toHaveValue('arcade');

  await pick.selectOption('classic');
  expect(await themeOf(page)).toEqual({ attr: 'classic', panel: CLASSIC_PANEL, stored: 'classic' });

  await page.reload();
  expect(await themeOf(page)).toEqual({ attr: 'classic', panel: CLASSIC_PANEL, stored: 'classic' });
  await expect(page.getByLabel('Theme')).toHaveValue('classic');

  await page.getByLabel('Theme').selectOption('arcade');
  await page.reload();
  expect(await themeOf(page)).toEqual({ attr: 'arcade', panel: ARCADE_PANEL, stored: 'arcade' });
  expect(errors).toEqual([]);
});

test('a junk stored value falls back to Arcade', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('gbd-theme', '<img src=x>'));
  await page.goto('/');
  expect((await themeOf(page)).attr).toBe('arcade');
  await expect(page.getByLabel('Theme')).toHaveValue('arcade');
});

// Switching theme must not move anything: every region, the board and the hand cards keep their boxes.
for (const [name, opts] of [['1366x768', { viewport: { width: 1366, height: 768 } }], ['iPhone 13', devices['iPhone 13']]]) {
  test(`${name}: switching theme never moves the layout`, async ({ browser }) => {
    const ctx = await browser.newContext(opts);
    const page = await ctx.newPage();
    const errors = watchErrors(page);
    await page.goto('/');
    await startMatch(page);
    const boxes = () => page.evaluate(() => {
      const r = (el) => { const b = el.getBoundingClientRect(); return [b.left, b.top, b.width, b.height].map((v) => Math.round(v)); };
      const out = {};
      document.querySelectorAll('[data-region]').forEach((el) => { out[el.dataset.region] = r(el); });
      out.frame = r(document.querySelector('.board-frame'));
      out.tile = r(document.querySelector('.tile'));
      out.cards = [...document.querySelectorAll('[data-region="hand"] .card')].map(r);
      out.buttons = [...document.querySelectorAll('[data-region="actions"] button')].map(r);
      out.scroll = [document.documentElement.scrollWidth, document.documentElement.scrollHeight];
      return out;
    });
    await page.evaluate(() => document.fonts.ready);
    const arcade = await boxes();
    await page.evaluate(() => window.__gb.Theme.set('classic'));
    await page.evaluate(() => document.fonts.ready);
    await page.waitForTimeout(100);
    const classic = await boxes();
    // same boxes, allowing 1 px of sub-pixel rounding between the two fonts
    const flat = (o) => JSON.stringify(o).match(/-?\d+(\.\d+)?/g).map(Number);
    const a = flat(arcade), c = flat(classic);
    expect(c.length).toBe(a.length);
    const moved = Object.keys(arcade).filter((k) => flat(arcade[k]).some((v, i) => Math.abs(v - flat(classic[k])[i]) > 1));
    expect(moved, JSON.stringify({ arcade, classic })).toEqual([]);
    expect(errors).toEqual([]);
    await ctx.close();
  });
}

// WCAG AA on the Arcade theme: >= 4.5:1 for body text, >= 3:1 for large text (24 px, or 18.66 px bold).
// Each text element is measured against every colour stop of the backgrounds behind it (worst case).
// No exemption for outlined or shadowed text. Disabled controls are exempt.
// Returns the failures and how many elements matching `track` were measured (to prove they were covered).
function auditContrast(track) {
  const parse = (c) => {
    const k = c.match(/color\(srgb ([^)]+)\)/);
    const p = (k ? k[1] : (c.match(/rgba?\(([^)]+)\)/) || [])[1] || '').split(/[ ,/]+/).filter(Boolean).map(Number);
    if (p.length < 3) return null;
    const s = k ? 255 : 1;
    return { r: p[0] * s, g: p[1] * s, b: p[2] * s, a: p.length > 3 ? p[3] : 1 };
  };
  const lin = (v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); };
  const L = (c) => 0.2126 * lin(c.r) + 0.7152 * lin(c.g) + 0.0722 * lin(c.b);
  const ratio = (a, b) => { const x = L(a), y = L(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); };
  const over = (f, b) => ({ r: f.r * f.a + b.r * (1 - f.a), g: f.g * f.a + b.g * (1 - f.a), b: f.b * f.a + b.b * (1 - f.a), a: 1 });
  const stops = (img) => (img.match(/(rgba?|color)\([^)]+\)/g) || []).map(parse).filter((c) => c && c.a >= 0.5);
  const backgrounds = (el) => {
    const layers = [];
    for (let e = el; e; e = e.parentElement) {
      const cs = getComputedStyle(e);
      const st = cs.backgroundImage !== 'none' ? stops(cs.backgroundImage) : [];
      const bc = parse(cs.backgroundColor);
      if (st.length) { layers.push(st); if (st.every((c) => c.a === 1)) break; }
      if (bc && bc.a > 0) { layers.push([bc]); if (bc.a === 1) break; }
    }
    let cands = [{ r: 0, g: 0, b: 0, a: 1 }];
    for (let i = layers.length - 1; i >= 0; i--) { const n = []; for (const f of layers[i]) for (const b of cands) n.push(f.a === 1 ? f : over(f, b)); cands = n.slice(0, 40); }
    return cands;
  };
  const fails = [];
  let tracked = 0;
  for (const el of document.querySelectorAll('body *')) {
    if (![...el.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim())) continue;
    if (el.closest('[hidden],script,style,option,:disabled,.dis,.dead') || el.classList.contains('coord')) continue;   // .coord: decorative tile watermark
    const r = el.getBoundingClientRect();
    if (!r.width || !r.height || r.bottom < 0 || r.top > innerHeight || r.right < 0 || r.left > innerWidth) continue;
    const cs = getComputedStyle(el);
    if (cs.visibility !== 'visible' || !parseFloat(cs.fontSize)) continue;
    let op = 1; for (let e = el; e; e = e.parentElement) op *= parseFloat(getComputedStyle(e).opacity);
    if (op < 0.1) continue;
    const fs = parseFloat(cs.fontSize), fw = parseInt(cs.fontWeight, 10);
    const need = fs >= 24 || (fs >= 18.66 && fw >= 700) ? 3 : 4.5;
    const fg = parse(cs.color);
    let worst = 99;
    if (track && el.matches(track)) tracked++;
    for (const b of backgrounds(el)) worst = Math.min(worst, ratio(fg.a < 1 ? over(fg, b) : fg, b));
    worst = 1 + (worst - 1) * op;
    if (worst < need) fails.push(`${el.tagName.toLowerCase()}.${[...el.classList].join('.')} "${el.textContent.trim().slice(0, 24)}" ${worst.toFixed(2)} < ${need}`);
  }
  return track ? { fails, tracked } : fails;
}

for (const [name, opts] of [['1366x768', { viewport: { width: 1366, height: 768 } }], ['iPhone 13', devices['iPhone 13']], ['Pixel 7', devices['Pixel 7']]]) {
  test(`${name}: Arcade text meets WCAG AA contrast (menu, match, card sheet)`, async ({ browser }) => {
    const ctx = await browser.newContext(opts);
    const page = await ctx.newPage();
    await page.goto('/');
    // the menu dialog fades in; measure once its entry animation is done, not mid-fade
    await page.evaluate(() => Promise.all(document.getAnimations().filter((a) => a.effect.getComputedTiming().iterations !== Infinity).map((a) => a.finished)));
    expect(await page.evaluate(auditContrast), 'menu').toEqual([]);
    await startMatch(page);
    expect(await page.evaluate(auditContrast), 'match').toEqual([]);
    if (name === '1366x768') {
      // seat initials on seat colours: the turn strip's order chips, player avatars and board tokens, all four seats
      const seats = await page.evaluate(auditContrast, '[data-region="turn"] .order span, .pp .avatar, .piece .tok .g');
      expect(seats.fails, 'seat initials').toEqual([]);
      expect(seats.tracked).toBeGreaterThanOrEqual(12);
      // end screen (seat names in seat colours)
      await page.evaluate(() => { const { Game, UI } = window.__gb; Game.s.winner = 0; Game.s.over = true; UI.showEnd(); });
      expect(await page.evaluate(auditContrast), 'end screen').toEqual([]);
      await page.evaluate(() => { window.__gb.Game.s.over = false; document.getElementById('endScreen').hidden = true; });
    }
    await page.locator('[data-region="hand"] .card').first().click();
    await page.waitForTimeout(300);
    expect(await page.evaluate(auditContrast), 'card selected / sheet open').toEqual([]);
    await ctx.close();
  });
}

// The gear in the top bar opens Settings, where the two looks are Rumble (the Arcade theme) and Classic.
test('the settings button switches between Rumble and Classic during a match', async ({ page }) => {
  const errors = watchErrors(page);
  await page.goto('/');
  await startMatch(page, 2);
  const gear = page.getByRole('button', { name: 'Settings' });
  await expect(gear).toBeVisible();
  await gear.click();
  const dlg = page.locator('#settings');
  await expect(dlg).toBeVisible();
  const rumble = dlg.getByRole('radio', { name: /Rumble/ });
  const classic = dlg.getByRole('radio', { name: /Classic/ });
  await expect(rumble).toHaveAttribute('aria-checked', 'true');

  await classic.click();
  expect(await themeOf(page)).toEqual({ attr: 'classic', panel: CLASSIC_PANEL, stored: 'classic' });
  await expect(classic).toHaveAttribute('aria-checked', 'true');
  await expect(rumble).toHaveAttribute('aria-checked', 'false');
  await expect(page.locator('#themeSelect')).toHaveValue('classic');   // the menu picker stays in step

  await page.getByRole('button', { name: 'Done' }).click();
  await expect(dlg).toBeHidden();
  await expect(gear).toBeFocused();
  expect(await page.evaluate(() => window.__gb.Game.s.phase)).not.toBe('roll');   // the match carried on untouched

  await gear.click();
  await rumble.click();
  await page.keyboard.press('Escape');
  await expect(dlg).toBeHidden();
  expect(await themeOf(page)).toEqual({ attr: 'arcade', panel: ARCADE_PANEL, stored: 'arcade' });
  await page.reload();
  expect((await themeOf(page)).attr).toBe('arcade');
  expect(errors).toEqual([]);
});
