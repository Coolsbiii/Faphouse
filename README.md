# Faphouse — clone

A working clone of faphouse.com: the same black/gold layout, header, search, filter pills, video-card grid, scene page, Ultra rail and legal footer — filled with full-length Faphouse scenes that stream free.

Plain static site, no build step:

- `index.html`, `css/style.css`, `js/app.js` — hash-routed front end (`#/videos`, `#/originals`, `#/c/<category>`, `#/u/<creator>`, `#/s/<query>`, `#/video/<id>`)
- `data/scenes.json` — generated catalogue; every playable entry is a complete scene (never a trailer or clip)
- `data/scrape-report.txt` — last crawl's per-page counts and matched/unmatched Originals list
- `scrape/build_catalog.py` — the crawler that rebuilds the catalogue from:
  - `faphouse.com/originals` — all 198 FapHouse Originals (titles, runtimes, thumbs, studios)
  - `porntrex.com` — Faphouse / FapHouse Originals mirror uploads with stable embed players
  - `fullporner.com` — FapHouse-tagged full scenes, stable player iframes
  - `sxyprn.net` — Faphouse tag pages (metadata)

A GitHub Actions workflow (`.github/workflows/scrape.yml`) re-runs the crawl on push to `scrape/**`, on demand, and daily, then commits the refreshed catalogue.

Run locally: serve the folder with any static server, or publish it with Run.
