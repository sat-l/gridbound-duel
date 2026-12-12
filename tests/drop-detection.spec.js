// Spec 002: players who drop out of online matches are detected by a heartbeat.
// These tests drive the real PeerRoom transport, but swap the PeerJS library for a
// tiny in-browser fake (window.Peer over BroadcastChannel), so no network is needed.
// The fake never fires 'close' when a page goes away, like a real data channel that
// dies abruptly, so only the heartbeat can notice the drop.
const { test, expect } = require('@playwright/test');

// Installed before the page's own script runs. PeerRoom.load() skips unpkg when window.Peer exists.
function installFakePeer() {
  class Emitter {
    constructor() { this._h = {}; }
    on(e, f) { (this._h[e] = this._h[e] || []).push(f); return this; }
    off(e, f) { this._h[e] = (this._h[e] || []).filter((g) => g !== f); return this; }
    once(e, f) { const g = (...a) => { this.off(e, g); f(...a); }; return this.on(e, g); }
    emit(e, ...a) { for (const f of (this._h[e] || []).slice()) f(...a); }
  }
  // Set window.__fakeNetDown = true to drop every message this page sends (a network hiccup).
  window.__fakeNetDown = false;
  class FakeConn extends Emitter {
    constructor(owner, peer, cid) { super(); this.owner = owner; this.peer = peer; this.cid = cid; this.open = false; }
    send(d) { if (!this.open || window.__fakeNetDown || this.owner.destroyed) return; this.owner.ch.postMessage({ t: 'data', to: this.peer, from: this.owner.id, cid: this.cid, d }); }
    close() { this.open = false; }
  }
  class FakePeer extends Emitter {
    constructor(id) {
      super(); this.id = id; this.destroyed = false; this.conns = new Map();
      this.ch = new BroadcastChannel('fake-peerjs');
      this.ch.onmessage = (e) => {
        const m = e.data; if (m.to !== this.id || this.destroyed) return;
        if (m.t === 'connect') {
          const c = new FakeConn(this, m.from, m.cid); this.conns.set(m.cid, c);
          this.emit('connection', c);
          this.ch.postMessage({ t: 'accept', to: m.from, from: this.id, cid: m.cid });
          setTimeout(() => { c.open = true; c.emit('open'); }, 0);
        } else if (m.t === 'accept') {
          const c = this.conns.get(m.cid); if (c) { c.open = true; c.emit('open'); }
        } else if (m.t === 'data') {
          const c = this.conns.get(m.cid); if (c && c.open) c.emit('data', m.d);
        }
      };
      setTimeout(() => this.emit('open', id), 0);
    }
    connect(to) {
      const cid = Math.random().toString(36).slice(2); const c = new FakeConn(this, to, cid);
      this.conns.set(cid, c); this.ch.postMessage({ t: 'connect', to, from: this.id, cid }); return c;
    }
    destroy() { this.destroyed = true; try { this.ch.close(); } catch (e) {} }
  }
  window.Peer = FakePeer;
}

async function startMatch(context) {
  await context.addInitScript(installFakePeer);
  const host = await context.newPage();
  const guest = await context.newPage();
  const errors = [];
  for (const p of [host, guest]) p.on('pageerror', (e) => errors.push(e.message));
  await host.goto('/');
  await guest.goto('/');
  const code = await host.evaluate(async () => {
    const err = await window.__gb.Net.host('Host');
    if (err) throw new Error(err);
    return window.__gb.Net.code;
  });
  const joinErr = await guest.evaluate((c) => window.__gb.Net.join(c, 'Guest'), code);
  expect(joinErr ?? null).toBeNull();
  await expect.poll(() => host.evaluate(() => window.__gb.Net.lobby.seats[1].k)).toBe('remote');
  await host.evaluate(() => {
    // A long turn timer so the turn clock never moves the game on by itself during the test.
    window.__gb.Net.lobby.sec = 0;
    window.__gb.Net.startHosted();
  });
  await expect.poll(() => guest.evaluate(() => (window.__gb.Net.lastSt ? window.__gb.Net.lastSt.P.length : 0))).toBe(2);
  return { host, guest, errors };
}

const hostLog = (host) => host.evaluate(() => window.__gb.Game.s.log.map((l) => l.text));

test('heartbeat: a link is expired only after the timeout of silence', async ({ page }) => {
  await page.goto('/');
  const r = await page.evaluate(() => {
    const { Heartbeat } = window.__gb;
    let t = 0;
    const hb = Heartbeat.create(8000, () => t);
    hb.touch('a'); hb.touch('b');
    const out = {};
    t = 5000; out.at5s = hb.expired();
    hb.touch('a');                      // 'a' is heard from again (a hiccup shorter than the timeout)
    t = 8000; out.at8s = hb.expired();  // exactly the timeout: not yet
    t = 8001; out.at8s1 = hb.expired(); // 'b' silent for longer than the timeout
    t = 13001; out.at13s = hb.expired().sort();
    hb.drop('b'); out.afterDrop = hb.expired();
    out.defaults = [Heartbeat.PING_MS, Heartbeat.TIMEOUT_MS];
    return out;
  });
  expect(r.at5s).toEqual([]);
  expect(r.at8s).toEqual([]);
  expect(r.at8s1).toEqual(['b']);
  expect(r.at13s).toEqual(['a', 'b']);
  expect(r.afterDrop).toEqual(['a']);
  // Detection must fit in about 10 s: timeout plus one check interval.
  expect(r.defaults[0] + r.defaults[1]).toBeLessThanOrEqual(10000);
});

test('PeerRoom: a joiner whose tab closes is replaced by a bot within ~10 s', async ({ context }) => {
  test.setTimeout(60_000);
  const { host, guest, errors } = await startMatch(context);
  await guest.close(); // the fake never fires 'close': only the heartbeat can notice
  const t0 = Date.now();
  await expect.poll(() => hostLog(host), { timeout: 12_000, intervals: [250] })
    .toContain('Guest disconnected. A bot takes over their seat.');
  expect(Date.now() - t0).toBeLessThan(11_000);
  expect(await host.evaluate(() => window.__gb.Game.s.players[1].kind)).toBe('bot');
  // The match keeps going: pass the turn to the dropped seat and the bot plays it back to the host.
  await host.evaluate(() => window.__gb.Game.nextTurn());
  await expect.poll(() => host.evaluate(() => [window.__gb.Game.s.turn, window.__gb.Game.s.turnNumber > 2]), { timeout: 30_000 })
    .toEqual([0, true]);
  expect(await hostLog(host)).toContain('Guest ended the turn.');
  expect(errors).toEqual([]);
});

test('PeerRoom: a joiner sees "host left" within ~10 s when the host goes away', async ({ context }) => {
  test.setTimeout(60_000);
  const { host, guest, errors } = await startMatch(context);
  await host.close();
  const t0 = Date.now();
  await expect(guest.locator('#joinMsg')).toHaveText('The host left, so the match ended.', { timeout: 12_000 });
  expect(Date.now() - t0).toBeLessThan(11_000);
  expect(await guest.evaluate(() => window.__gb.Net.mode)).toBe('local');
  expect(errors).toEqual([]);
});

test('PeerRoom: a network hiccup shorter than the timeout does not kick anyone', async ({ context }) => {
  test.setTimeout(60_000);
  const { host, guest, errors } = await startMatch(context);
  // Both directions go quiet for 4 s, then the link recovers.
  await Promise.all([host, guest].map((p) => p.evaluate(() => { window.__fakeNetDown = true; })));
  await host.waitForTimeout(4000);
  await Promise.all([host, guest].map((p) => p.evaluate(() => { window.__fakeNetDown = false; })));
  // Wait past the point where a 4 s hiccup plus the timeout would have fired.
  await host.waitForTimeout(6000);
  expect((await hostLog(host)).some((t) => t.includes('disconnected'))).toBe(false);
  expect(await host.evaluate(() => window.__gb.Game.s.players[1].kind)).toBe('remote');
  expect(await guest.evaluate(() => window.__gb.Net.mode)).toBe('client');
  expect(errors).toEqual([]);
});
