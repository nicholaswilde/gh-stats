#!/usr/bin/env python3
"""Add one or more owner/repo entries to config.json."""

from __future__ import annotations

import argparse
import json
import re
import sys
from pathlib import Path

ROOT_DIR = Path(__file__).resolve().parent.parent
DEFAULT_CONFIG_PATH = ROOT_DIR / "config.json"
REPO_RE = re.compile(r"^[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+$")


def validate_repo(repo: str) -> str:
  cleaned = repo.strip()
  if not REPO_RE.match(cleaned):
    raise ValueError(f"Invalid repository format '{repo}': expected owner/repo")
  return cleaned


def add_repos(repos: list[str], config_path: Path = DEFAULT_CONFIG_PATH) -> list[str]:
  validated = [validate_repo(r) for r in repos]

  if config_path.exists():
    config = json.loads(config_path.read_text(encoding="utf-8"))
  else:
    config = {"title": "GitHub Stats", "repos": []}

  existing = list(config.get("repos", []))
  seen_lower = {r.lower(): r for r in existing}
  added: list[str] = []

  for repo in validated:
    key = repo.lower()
    if key not in seen_lower:
      seen_lower[key] = repo
      existing.append(repo)
      added.append(repo)

  config["repos"] = sorted(existing, key=str.lower)
  config_path.parent.mkdir(parents=True, exist_ok=True)
  config_path.write_text(json.dumps(config, indent=2) + "\n", encoding="utf-8")
  return added


def main(argv: list[str] | None = None) -> int:
  parser = argparse.ArgumentParser(description="Add repositories to config.json")
  parser.add_argument("repos", nargs="+", help="Repositories in owner/repo format")
  parser.add_argument(
    "--config",
    type=Path,
    default=DEFAULT_CONFIG_PATH,
    help="Path to config.json",
  )
  args = parser.parse_args(argv)

  try:
    added = add_repos(args.repos, config_path=args.config)
  except ValueError as exc:
    print(f"Error: {exc}", file=sys.stderr)
    return 1

  if added:
    print(f"Added: {', '.join(added)}")
  else:
    print("No new repositories added.")
  return 0


if __name__ == "__main__":
  raise SystemExit(main())
