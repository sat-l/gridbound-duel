# Gridbound Duel

A tactical card and dice battle for 2 to 4 players (humans or bots) on a grid.
Players can play on one device, or online: one browser hosts and others join with a 5-letter code.

## Shape of the project
- The whole game is **one file: `index.html`** (HTML, CSS and JS inline). There is no build step and no framework. Keep it that way unless a spec says otherwise.
- Hosted as a static site on GitHub Pages. The deploy job publishes `index.html` only.
- Main modules inside the `<script>`: `Cards`, `Board` (pathfinding, line of sight, anti-trap), `Maps`, `Game` (the rules engine; it is authoritative), `Agent`/`Planner` (bots), `UI`, `Net`.
- `window.__gb` exposes these modules for tests. Do not remove it.

## Online play
- `Net` is host-authoritative: the host's browser runs `Game`; joiners send intents and receive packed state (`Net.pack`).
- Transport is picked in `Net.getRoom()`: Claude's `room` API when inside Claude, `MockRoom` with `?mockroom` (BroadcastChannel, same browser, for tests), otherwise `PeerRoom` (WebRTC via the public PeerJS service, loaded from unpkg).
- Joiners must never receive other players' hands. Only the joiner's own hand is sent.

## Commands
- `npm install` then `npx playwright install chromium` (first time)
- `npm run serve` serves the game at http://localhost:5173
- `npm test` runs the Playwright tests in `tests/` (uses `?mockroom`, no network needed for multiplayer)

## Rules for changes
- One task per branch and pull request. Never push to `main`.
- Run `npm test` before you stop. Add or update a test for every behaviour you change.
- Do not weaken or delete existing tests to make a change pass.
- Keep the page loading with zero console errors.
- Treat maps, names and anything received from other players as untrusted input (see `Maps.clean`).
