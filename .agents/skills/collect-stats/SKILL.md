---
name: collect-stats
description: >-
  Collect GitHub and flasher analytics or generate mock data into public/data/stats.json, preview locally, and verify tests. Trigger: /collect-stats, "collect stats", "generate mock data", "refresh stats".
---

# Collect Stats Skill

Refresh `public/data/stats.json` with live GitHub/flasher metrics or deterministic mock data.

## Workflow

1. **Collect Live Data** (requires `GH_STATS_TOKEN`; optional `DASHBOARD_PASSPHRASE`, `FLASHER_STATS_URL`, `FLASHER_STATS_TOKEN`):

   ```bash
   task collect
   # Backfill historical stargazer counts:
   task collect -- --backfill-stars
   ```

2. **Generate Mock Data** (no API token required):

   ```bash
   task mock
   ```

3. **Preview & Verify**:

   ```bash
   task serve   # http://localhost:8000
   task test
   ```

4. **Security**:
   Never commit `.env`, `worker/.dev.vars`, or raw tokens/passphrases (`GH_STATS_TOKEN`, `DASHBOARD_PASSPHRASE`, `FLASHER_STATS_TOKEN`).
