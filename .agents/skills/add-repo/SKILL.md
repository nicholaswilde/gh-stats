---
name: add-repo
description: >-
  Add one or more owner/repo entries to config.json via task add-repo, verify with pytest, and reference Fixes #<number> when closing issues. Trigger: /add-repo, "add repo", "track repository".
---

# Add Repo Skill

Onboard `owner/repo` targets into `config.json`.

## Workflow

1. **Add Repository**:

   ```bash
   task add-repo -- <owner/repo>
   ```

   Multiple repos accepted as space-separated args. Script (`scripts/add_repo.py`) validates `owner/repo` format, deduplicates case-insensitively, and sorts `config.json`.

2. **Verify Tests**:

   ```bash
   rtk test uv run pytest -v
   ```

3. **Commit**:
   Stage `config.json` explicitly and include `Fixes #<number>` when closing a repo-request GitHub issue.
