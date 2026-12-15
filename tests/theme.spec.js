// Arena colour theme: tokens live in :root and the main pieces read them.
const { test, expect } = require('@playwright/test');

test('theme tokens drive the arena look', async ({ page }) => {
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  await page.goto('/');
  const t = await page.evaluate(() => {
    const root = getComputedStyle(document.documentElement);
    const tok = (k) => root.getPropertyValue(k).trim().toLowerCase();
    const rgb = (hex) => { const n = parseInt(hex.slice(1), 16); return `rgb(${n >> 16}, ${(n >> 8) & 255}, ${n & 255})`; };
    const start = [...document.querySelectorAll('#menu .btn.primary')][0];
    const dlg = document.querySelector('#menu .dialog');
    return {
      ink: tok('--ink'), gold: tok('--gold'), go: tok('--go'), fontD: tok('--font-d'),
      inkRgb: rgb(tok('--ink')), goldRgb: rgb(tok('--gold')),
      btnBorder: getComputedStyle(start).borderTopColor, btnBg: getComputedStyle(start).backgroundImage,
      dlgBorder: getComputedStyle(dlg).borderTopColor, dlgBorderW: parseFloat(getComputedStyle(dlg).borderTopWidth),
      title: getComputedStyle(dlg.querySelector('h2')).color, titleFont: getComputedStyle(dlg.querySelector('h2')).fontFamily
    };
  });
  for (const k of ['ink', 'gold', 'go']) expect(t[k], k).toMatch(/^#[0-9a-f]{6}$/);
  expect(t.fontD).toContain('lilita one');
  expect(t.titleFont).toContain('Lilita One');
  expect(t.title, 'menu title in hero yellow').toBe(t.goldRgb);
  expect(t.btnBorder, 'buttons have an ink outline').toBe(t.inkRgb);
  expect(t.btnBg, 'primary button is a gradient').toContain('linear-gradient');
  expect(t.dlgBorder).toBe(t.inkRgb);
  expect(t.dlgBorderW).toBeGreaterThanOrEqual(3);
  expect(errors).toEqual([]);
});
