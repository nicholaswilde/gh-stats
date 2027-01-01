# :bar_chart: GitHub Stats :star:

[![Collect GitHub Analytics](https://img.shields.io/github/actions/workflow/status/nicholaswilde/gh-stats/collect.yml?branch=main&label=collect&style=for-the-badge&logo=github-actions)](https://github.com/nicholaswilde/gh-stats/actions/workflows/collect.yml)
[![Deploy to GitHub Pages](https://img.shields.io/github/actions/workflow/status/nicholaswilde/gh-stats/pages.yml?branch=main&label=pages&style=for-the-badge&logo=github-actions)](https://github.com/nicholaswilde/gh-stats/actions/workflows/pages.yml)
[![Test](https://img.shields.io/github/actions/workflow/status/nicholaswilde/gh-stats/test.yml?branch=main&label=test&style=for-the-badge&logo=github-actions)](https://github.com/nicholaswilde/gh-stats/actions/workflows/test.yml)
[![Coverage](https://img.shields.io/coveralls/github/nicholaswilde/gh-stats?style=for-the-badge&logo=coveralls)](https://coveralls.io/github/nicholaswilde/gh-stats)
[![Task](https://img.shields.io/badge/Task-Enabled-brightgreen?style=for-the-badge&logo=task&logoColor=white)](https://taskfile.dev/#/)

Zero-build static GitHub Pages analytics dashboard styled with Catppuccin Mocha and Latte. Tracks long-term repository stars, forks, release downloads, traffic views/clones, referrers, popular paths, ESP32 Web Flasher install metrics, and GitHub profile views.

## :sparkles: Features

- **Automatic Repository Discovery**: Discovers owned repositories with fork, archive, and name exclusions alongside explicit entries in `config.json`.
- **Optional AES-256-GCM Encryption**: Encrypts `public/data/stats.json` with PBKDF2-SHA256 (250,000 iterations) so private traffic metrics can be unlocked client-side in the browser.
- **Historical Star Backfill**: Supports `--backfill-stars` to populate historical cumulative star counts from stargazer timestamps.
- **ESP32 Web Flasher Tracking**: Includes a Cloudflare Worker + D1 backend (`worker/`) to record firmware flash counts by repository and version.
- **GitHub Profile Views Badge**: Serves a no-cache SVG counter badge (`GET /badge`) backed by D1 and displays daily profile views alongside repository metrics.
- **Catppuccin Theme**: Mocha default with persistent Latte light-mode toggle, sortable/searchable overview table, expandable release assets and flasher versions, period-over-period KPI deltas, and URL state sync.

## :rocket: Quick Start

```bash
# Install Python, Node, and Playwright dependencies
task setup

# Generate mock analytics data
task mock

# Serve dashboard locally on http://localhost:8000
task serve

# Run Python and Playwright tests
task test
```

## :hammer_and_wrench: Task Commands

- `task setup` — Install `uv`, `npm`, and Playwright Chromium dependencies.
- `task mock` — Generate sample data in `public/data/stats.json`.
- `task collect` — Run `scripts/collect.py` (pass `-- --backfill-stars` to backfill stars).
- `task add-repo -- owner/repo` — Add repositories to `config.json`.
- `task serve` — Serve the dashboard locally at `http://localhost:8000`.
- `task test` — Run `pytest`, Cloudflare Worker (`node --test`), and Playwright E2E tests (`task test:worker` runs Worker tests only).
- `task coveralls` — Upload Python test coverage to Coveralls.io (requires `COVERALLS_REPO_TOKEN` in `.env`).
- `task lint` — Run Markdown (`rumdl`), YAML (`yamllint-rs`), and TOML (`taplo`) linters.
- `task llms` — Regenerate `llms-full.txt` from `llms.txt` and project Markdown docs.
- `task docker:up` / `task docker:down` / `task docker:test` — Build, run, and test the `nginx:alpine` container on port `8080`.
- `task worker:dev` / `task worker:deploy` / `task worker:migrate` — Run, deploy, or migrate the remote D1 schema for the Cloudflare Worker.

## :gear: GitHub Actions & Pages Setup

1. Enable **Settings → Pages → Source: GitHub Actions**.
2. Add repository secrets as needed:
   - `GH_STATS_TOKEN`: Personal Access Token with `repo` (or `public_repo` + push access for traffic metrics) scope.
   - `DASHBOARD_PASSPHRASE` *(optional)*: Passphrase to encrypt `public/data/stats.json`.
   - `FLASHER_STATS_URL` *(optional)*: Worker `/stats` endpoint URL.
   - `FLASHER_STATS_TOKEN` *(optional)*: Bearer token matching `STATS_API_TOKEN` on the Worker.
3. Update `config.json` with your username or run `task add-repo -- owner/repo`.

## :cloud: Cloudflare Worker Setup

Located in [`worker/`](worker/):

```bash
cd worker
npm install
npx wrangler login --device --browser=false

# Create D1 database and apply schema
npx wrangler d1 create flash-stats
npx wrangler d1 execute flash-stats --remote --file=./schema.sql

# Local dev vars (gitignored)
cp .dev.vars.example .dev.vars

# Deploy Worker
npx wrangler deploy
```

### Shared API Token (`STATS_API_TOKEN`)

`STATS_API_TOKEN` is a self-generated shared secret (not issued by Cloudflare or GitHub). The Worker validates `GET /stats` against `STATS_API_TOKEN`, and `scripts/collect.py` sends `FLASHER_STATS_TOKEN` in the `Authorization: Bearer` header—both must match.

From the repository root, generate a random token and upload it to both Cloudflare and GitHub Actions:

```bash
TOKEN=$(openssl rand -hex 32)
printf '%s' "$TOKEN" | (cd worker && npx wrangler secret put STATS_API_TOKEN)
printf '%s' "$TOKEN" | gh secret set FLASHER_STATS_TOKEN --repo nicholaswilde/gh-stats
gh secret set FLASHER_STATS_URL --repo nicholaswilde/gh-stats --body "https://flash-stats.nicholaswilde.io/stats"
unset TOKEN
```

### `esp32-web-flasher` Integration

Send flash events from the browser with `navigator.sendBeacon`:

```javascript
navigator.sendBeacon(
  "https://flash-stats.nicholaswilde.io/event",
  JSON.stringify({ repo: "nicholaswilde/esp32-web-flasher", version: "v1.4.2" })
);
```

### GitHub Profile Views Badge

The Worker also serves a `yhype.me/ghpvc`-style SVG counter badge at `GET /badge` and includes `profile_views` history in `GET /stats` (no extra GitHub Actions secrets required):

```bash
# Apply the updated D1 schema (adds profile_views table)
task worker:migrate

# Deploy Worker
task worker:deploy
```

Embed the badge in your profile `README.md` (e.g., `nicholaswilde/nicholaswilde/README.md`):

```markdown
![Profile views](https://flash-stats.nicholaswilde.io/badge?username=nicholaswilde)
```

Supported query parameters:

- `username` — GitHub username (defaults to `ALLOWED_OWNER`; restricted to `ALLOWED_OWNER` when set).
- `label` — Left badge text (default: `Profile views`, max 64 chars).
- `color` — Named color (`blue`, `brightgreen`, `green`, `yellow`, `orange`, `red`, `purple`, `pink`, `mauve`, `teal`, `lavender`, `peach`, `lightgrey`, `gray`, `grey`) or 3-/6-digit hex (default: `8839ef`).
- `labelColor` — Left background color; named color or 3-/6-digit hex (default: `555555`).
- `style` — `for-the-badge` (default), `flat`, or `flat-square`.
- `base` — Non-negative integer offset added to the stored count (default: `0`).
- `abbreviated` — `true` or `1` for compact notation (`1.2K`, `3.4M`).
- `increment` — `false` or `0` to read the badge without incrementing the counter.

Because GitHub serves embedded README images through its `camo` proxy, counts reflect total badge loads (including reloads and bots) rather than unique visitors. The badge returns `Cache-Control: max-age=0, no-cache, no-store, must-revalidate`, `Pragma: no-cache`, `Expires: 0`, and a count-based `ETag` to prevent proxy caching.

### Abuse Protection & Rate Limiting

`POST /event` enforces a `1024`-byte (1 KB) UTF-8 request body limit (returning `413` if exceeded) and validates `ALLOWED_OWNER` (returning `403` for other owners). To additionally reject `POST /event` requests missing or outside `ALLOWED_ORIGINS` when `*` is not listed, set `"STRICT_ORIGIN": "true"` (or `"1"`) under `"vars"` in [`worker/wrangler.jsonc`](worker/wrangler.jsonc).

Because Worker-level checks do not throttle non-browser `POST` floods on their own, configure a Cloudflare WAF Rate Limiting rule on the custom domain (**Security → WAF → Rate limiting rules**):

- **Expression**: `(http.host eq "flash-stats.nicholaswilde.io" and http.request.uri.path eq "/event" and http.request.method eq "POST")`
- **Characteristics**: IP
- **Threshold**: e.g., `10` requests per `10 seconds`
- **Action**: `Block`

## :robot: AI Context

- [llms.txt](llms.txt) — Concise LLM index per the [llmstxt.org](https://llmstxt.org/) specification.
- [llms-full.txt](llms-full.txt) — Consolidated full-text Markdown documentation generated by `task llms`.

## :handshake: Contributing

Contributions, issues, and feature requests are welcome via GitHub Issues and Pull Requests. Run `task test` and `task lint` before submitting changes.

## :balance_scale: License

​[Apache License 2.0](LICENSE)

## :writing_hand: Author

​This project was started in 2026 by [Nicholas Wilde][2].

[2]: <https://github.com/nicholaswilde/>
