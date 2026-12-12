# BBA Basketball Scorer

Browser-based basketball scorekeeper and post-game visualization for BBA games.

## Included

- Court-based event annotation with players, actions, zones, assists, rebounds, substitutions, quarters, and video time.
- Local persistence and JSON import/export.
- Visible last-play summary with score, contextual undo, and `⌘Z` / `Ctrl+Z` undo.
- Editing a recorded play from the play list, including player, team, action, and zone.
- Shared light/dark theme between the scorer and visualization.
- Full-court Three.js replay with filters, shot chart, box score, playback speeds, camera presets, and hide/show panels.

## Run locally

```bash
python3 -m http.server 5178 --bind 127.0.0.1
```

Open `http://localhost:5178/index.html` for the scorer or `http://localhost:5178/viz.html` for visualization.

The app is intentionally dependency-light and uses the vendored Three.js module in `vendor/`.

