---
name: test-fix
description: >-
  Run Python pytest and Playwright E2E test suites via task test, diagnose and fix failures, and verify green build. Trigger: /test-fix, "run tests", "fix tests", "test suite".
---

# Test & Fix Skill

Run full Python unit and Playwright E2E test suites and resolve regressions.

## Workflow

1. **Run Full Suite**:

   ```bash
   rtk test task test
   ```

   Or target individually:

   ```bash
   rtk test task test:python   # uv run pytest -v
   rtk test task test:e2e      # npx playwright test
   ```

2. **Diagnose & Fix**:
   - Inspect failing unit test in `tests/test_collect.py` or E2E spec in `tests/e2e/dashboard.spec.js`.
   - Use `rtk uv run` for Python commands and `rtk ripwire` / `codegraph_explore` to trace affected symbols.
   - Re-run `rtk test task test` after fixes until all suites pass.

3. **Commit**:
   Include `Fixes #<number>` in commit messages when resolving a tracked GitHub issue.
