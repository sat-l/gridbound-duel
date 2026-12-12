# Gridbound Duel

A tactical card and dice battle for 2 to 4 players. Roll, move, play a card and outlast your rivals on a grid battlefield.

**Play:** https://sat-l.github.io/gridbound-duel/

## Modes
- **This device:** any mix of humans and bots on one screen.
- **Host online:** get a 5-letter code and read it out. Friends open the same page and choose **Join with code**.

Online play connects browsers directly (WebRTC through the free PeerJS service). The host's browser runs the match, so keep that tab open. Some strict networks block direct connections.

## Development
```
npm install
npx playwright install chromium
npm run serve   # http://localhost:5173
npm test
```

## License
MIT. See [LICENSE](LICENSE).
