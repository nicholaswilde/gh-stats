# GitHub Stats Project Rules

- **Zero-Build Static Frontend**: `public/index.html`, `public/js/app.js`, `public/css/style.css` served directly; no bundlers, transpilers, or build steps. Default theme Catppuccin Mocha with Latte toggle.
- **Data Contract**: Dashboard consumes `public/data/stats.json` (plain JSON or AES-256-GCM encrypted with PBKDF2-SHA256 250,000 iterations). Repository discovery and explicit targets live in `config.json`.
- **Task Automation**: Use `Taskfile.yml` tasks (`task collect`, `task mock`, `task add-repo -- owner/repo`, `task serve`, `task test`, `task docker:test`, `task worker:dev`, `task worker:deploy`) and prefix Python commands with `rtk uv run`.
- **Secrets Hygiene**: Never commit `.env`, `worker/.dev.vars`, `GH_STATS_TOKEN`, `DASHBOARD_PASSPHRASE`, or `FLASHER_STATS_TOKEN`.
- **GitHub Pages Workflow**: Keep `.github/workflows/pages.yml` split into separate `build` and `deploy` jobs.
