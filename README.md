# Open Disclosure

**Open Disclosure** benchmarks SEC-registered investment advisers by AUM,
client mix, compensation structure, and affiliated deal-structuring arms —
built on public regulatory data (SEC Form ADV, IAPD, EDGAR).

The site is **https://open-disclosure.com** (Cloudflare Workers static
assets). **https://ricksterz.github.io/advisorapp/** is the GitHub Pages
mirror. The deployed site has no backend: the React app filters JSON in the
browser.

See [CLAUDE.md](CLAUDE.md) for the project brief, data sources, schema, and build order.

## How the firm list is published

`.github/workflows/pages.yml` runs on every push to `main`, on manual
dispatch, and monthly on the 5th at 06:00 UTC. It resolves the latest SEC
firm feed itself (`etl.fetch_latest`). A repository variable
`ADV_COMPILATION_URL` can pin an exact compilation URL; when it is unset,
the workflow finds the newest `IA_FIRM_SEC_Feed`. If that feed cannot be
resolved or fetched, the workflow fails and leaves the live firm list
unchanged. After export, the new firm count is checked against the list
currently published on Pages and open-disclosure.com (or a safe baseline
if that live count cannot be read) so a truncated feed cannot replace
production.

The workflow exports `firms.json` and deploys the frontend to GitHub Pages.
Firms that drop off that list are written to `archived_firms.json` so
`/firm/<crd>` stays available as an archival page. A firm that later
reappears in `firms.json` is removed from the archive. `sitemap.xml` still
lists only currently registered firms.
Cloudflare builds on pushes to `main` (`scripts/cf_build.sh`) and copies
those files. A monthly run does not push to `main` — main only accepts pull
requests — so it does not start a Cloudflare build. The production worker
serves `/firms.json` and `/archived_firms.json` from the Pages deploy, so
the firm list on open-disclosure.com updates with the monthly refresh.
Prerendered HTML and `sitemap.xml` on Cloudflare update on the next push. To rebuild those on
the monthly run, set the Actions secret `CLOUDFLARE_DEPLOY_HOOK` to a
Workers Builds deploy hook URL; the workflow POSTs it after a scheduled or
manual Pages deploy. No other secret is required for the firm list itself.

## Other datasets

Brochure flags, ownership, private funds, disclosures, 13F, Form D, the
January trajectory reports, and the rest are produced on a workstation by
`scripts/refresh_deal_flags.sh` and committed. CI does not refresh them.
`.github/workflows/dataset-freshness.yml` compares those files with the
published firm list every Monday at 08:00 UTC and on the 6th (the day after
the monthly firm-list refresh). It fails, and opens or updates one issue,
when a dataset is past its allowance. Form 13F, Form D, and the January
reports are judged on their own calendars so a quarter or year that is not
out yet is not flagged. The check does not download or commit data.

## Layout

- `etl/` — Python ingestion (Form ADV bulk data and the workstation datasets)
- `frontend/` — React (Vite) UI
- `worker/` — Cloudflare Worker for hashed assets and the firm-list proxy
- `backend/` — optional FastAPI layer over the same DuckDB file. The
  deployed site does not use it.

## Quick start

```bash
cd frontend && npm ci && npm run dev   # http://localhost:5173
```

The committed `frontend/public/firms.json` is a small sample. To build a
full firm list locally:

```bash
pip install -r requirements.txt
python -m etl.fetch_latest --dest data/raw/latest_adv.xml.gz
python -m etl.ingest_adv --input data/raw/latest_adv.xml.gz --db data/advisor.duckdb
python -m etl.export_json --db data/advisor.duckdb --out frontend/public/firms.json
```

The optional API, unused by the deployed site:

```bash
uvicorn backend.app.main:app --reload   # http://localhost:8000/api/firms
```

## Tests

```bash
pytest etl/tests/
```

## Deployment

**Analytics.** The frontend loads the Cloudflare Web Analytics beacon in
production builds only, and only when a token is configured. After enabling
Web Analytics in the Cloudflare dashboard, set the token as an environment
variable in the Cloudflare Pages/Workers build settings (or in the CI build
environment):

```
VITE_CF_ANALYTICS_TOKEN=<your Web Analytics token>
```

Local dev builds never load the beacon, and production builds without the
variable simply skip it.

Google Analytics 4 (measurement ID `G-GYN9JCX9QR`) is wired directly in
`frontend/index.html` — measurement IDs are public, so no build variable is
needed. Like the Cloudflare beacon, it loads in production builds only.

To keep your own visits out of the numbers, open any page once with
`?internal=1` in each browser you use (e.g. `https://open-disclosure.com/?internal=1`).
That browser is remembered as internal on any network — home, mobile, VPN —
and GA receives `traffic_type=internal`, which the property's *Internal
Traffic* data filter (Admin → Data filters, set to Active) drops; the
Cloudflare beacon is skipped for it. `?internal=0` undoes it. The parameter is
removed from the address bar immediately. Automated browsers
(`navigator.webdriver`, e.g. Playwright) load neither tag.
