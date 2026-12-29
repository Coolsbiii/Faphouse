# Faphouse — clone

A working clone of faphouse.com: same black/gold layout, header, card grid, scene page, footer — filled with full-length Faphouse scenes that stream free from mirror sites.

Plain static site, no build step:

- `index.html`, `css/style.css`, `js/app.js` — hash-routed front end (`#/videos`, `#/originals`, `#/c/<category>`, `#/s/<query>`, `#/video/<id>`)
- `data/scenes.json` — generated catalogue (every entry a complete scene, never a trailer)
- `scrape/build_catalog.py` — crawler that rebuilds `data/scenes.json` from:
  - `faphouse.com/originals` — all 198 FapHouse Originals (titles, runtimes, thumbs, studios)
  - `porntrex.com/search/faphouse/` — Faphouse mirror uploads with stable embed players
  - `fullporner.com/search?q=faphouse` — FapHouse tag, stable player iframes
  - `noodlemagazine.com/video/faphouse` — `[Faphouse]` full scenes, direct mp4

A GitHub Actions workflow (`.github/workflows/scrape.yml`) re-runs the crawl on push, on demand, and daily, then commits the refreshed catalogue.

Run locally: open `index.html` over any static server, or publish the repo.
