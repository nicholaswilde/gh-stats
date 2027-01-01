#!/usr/bin/env python3
"""Generate realistic mock analytics data for local dashboard testing."""

from __future__ import annotations

import argparse
import json
import os
import random
import sys
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any

SCRIPT_DIR = Path(__file__).resolve().parent
ROOT_DIR = SCRIPT_DIR.parent
if str(SCRIPT_DIR) not in sys.path:
  sys.path.insert(0, str(SCRIPT_DIR))

from collect import (
  DEFAULT_OUTPUT_PATH,
  encrypt_payload,
  sort_flasher_stats,
  sort_profile_views,
  utc_now_iso,
)

MOCK_REPO_SPECS = [
  {
    "full_name": "nicholaswilde/esp32-web-flasher",
    "description": "Zero-build browser web flasher for ESP32 devices",
    "language": "JavaScript",
    "base_stars": 140,
    "base_forks": 24,
    "base_views": 220,
    "releases": [
      ("v1.4.2", "2026-11-10", ["esp32-web-flasher-v1.4.2.zip", "manifest.json"]),
      ("v1.4.1", "2026-10-18", ["esp32-web-flasher-v1.4.1.zip"]),
      ("v1.3.0", "2026-09-22", ["esp32-web-flasher-v1.3.0.zip"]),
    ],
    "versions": ["v1.4.2", "v1.4.1", "v1.3.0"],
  },
  {
    "full_name": "nicholaswilde/gh-stats",
    "description": "Catppuccin Mocha GitHub repository analytics dashboard",
    "language": "Python",
    "base_stars": 85,
    "base_forks": 11,
    "base_views": 160,
    "releases": [
      ("v0.3.0", "2026-11-28", ["gh-stats-v0.3.0.tar.gz"]),
      ("v0.2.0", "2026-10-05", ["gh-stats-v0.2.0.tar.gz"]),
    ],
    "versions": [],
  },
  {
    "full_name": "nicholaswilde/tfa",
    "description": "Fast CLI two-factor TOTP authenticator written in Rust",
    "language": "Rust",
    "base_stars": 210,
    "base_forks": 18,
    "base_views": 310,
    "releases": [
      ("v2.1.0", "2026-11-20", ["tfa-linux-amd64.tar.gz", "tfa-linux-arm64.tar.gz", "tfa-macos-arm64.tar.gz"]),
      ("v2.0.0", "2026-10-01", ["tfa-linux-amd64.tar.gz", "tfa-windows-amd64.zip"]),
    ],
    "versions": [],
  },
  {
    "full_name": "nicholaswilde/esphome-sensors",
    "description": "Custom ESPHome firmware builds and sensor configurations",
    "language": "C++",
    "base_stars": 62,
    "base_forks": 9,
    "base_views": 95,
    "releases": [
      ("v1.2.0", "2026-11-15", ["sensor-node-c3.bin", "sensor-node-s3.bin"]),
      ("v1.1.0", "2026-09-28", ["sensor-node-c3.bin"]),
    ],
    "versions": ["v1.2.0", "v1.1.0"],
  },
]


def generate_mock_data(days: int = 90) -> dict[str, Any]:
  """Generate deterministic sample analytics for 4 repositories and flasher stats."""
  rng = random.Random(42)
  today_date = datetime.now(timezone.utc).date()
  dates = [(today_date - timedelta(days=offset)).isoformat() for offset in range(days - 1, -1, -1)]

  repos: dict[str, Any] = {}
  flasher_daily: dict[str, int] = {day: 0 for day in dates}
  flasher_by_repo: dict[str, Any] = {}

  for spec in MOCK_REPO_SPECS:
    slug = spec["full_name"]
    stars = spec["base_stars"]
    forks = spec["base_forks"]
    open_issues = rng.randint(2, 9)

    releases: list[dict[str, Any]] = []
    total_downloads = 0
    for idx, (tag, pub, asset_names) in enumerate(spec["releases"]):
      assets = []
      rel_dl = 0
      for a_name in asset_names:
        dl = rng.randint(60, 420) * (len(spec["releases"]) - idx)
        rel_dl += dl
        assets.append({"name": a_name, "downloads": dl})
      total_downloads += rel_dl
      releases.append({
        "tag": tag,
        "name": tag,
        "published_at": pub,
        "downloads": rel_dl,
        "assets": assets,
      })

    history: dict[str, dict[str, int]] = {}
    running_dl = max(0, total_downloads - days * 6)
    spike_day_1 = rng.randint(days // 4, days // 2)
    spike_day_2 = rng.randint(days // 2, max(days // 2 + 1, days - 5))

    for idx, day in enumerate(dates):
      if rng.random() < 0.38:
        stars += rng.randint(1, 3)
      if rng.random() < 0.14:
        forks += 1
      open_issues = max(0, open_issues + rng.choice([-1, 0, 0, 0, 1]))
      running_dl = min(total_downloads, running_dl + rng.randint(2, 12))

      spike = 1.0
      if abs(idx - spike_day_1) <= 1 or abs(idx - spike_day_2) <= 1:
        spike = rng.uniform(2.2, 3.4)

      views = int((spec["base_views"] + rng.randint(-30, 50)) * spike)
      unique_views = max(1, int(views * rng.uniform(0.55, 0.72)))
      clones = max(1, int(views * rng.uniform(0.18, 0.34)))
      unique_clones = max(1, int(clones * rng.uniform(0.5, 0.7)))

      history[day] = {
        "stars": stars,
        "forks": forks,
        "open_issues": open_issues,
        "downloads": running_dl if idx < len(dates) - 1 else total_downloads,
        "views": views,
        "unique_views": unique_views,
        "clones": clones,
        "unique_clones": unique_clones,
      }

    referrers = [
      {"referrer": "github.com", "count": rng.randint(180, 540), "uniques": rng.randint(90, 260)},
      {"referrer": "google.com", "count": rng.randint(90, 280), "uniques": rng.randint(60, 170)},
      {"referrer": "news.ycombinator.com", "count": rng.randint(20, 140), "uniques": rng.randint(15, 95)},
      {"referrer": "reddit.com", "count": rng.randint(15, 110), "uniques": rng.randint(10, 80)},
    ]

    paths = [
      {"path": f"/{slug}", "title": f"{slug}: {spec['description']}", "count": rng.randint(300, 900), "uniques": rng.randint(180, 520)},
      {"path": f"/{slug}/releases", "title": f"Releases · {slug}", "count": rng.randint(90, 320), "uniques": rng.randint(60, 190)},
      {"path": f"/{slug}/blob/main/README.md", "title": f"README.md · {slug}", "count": rng.randint(40, 160), "uniques": rng.randint(25, 110)},
    ]

    repos[slug] = {
      "full_name": slug,
      "description": spec["description"],
      "language": spec["language"],
      "html_url": f"https://github.com/{slug}",
      "stars": stars,
      "forks": forks,
      "open_issues": open_issues,
      "total_downloads": total_downloads,
      "history": history,
      "referrers": referrers,
      "paths": paths,
      "releases": releases,
    }

    if spec["versions"]:
      repo_daily: dict[str, int] = {}
      repo_versions: dict[str, int] = {v: 0 for v in spec["versions"]}
      repo_total = 0
      for day in dates:
        flashes_today = rng.randint(2, 18)
        repo_daily[day] = flashes_today
        flasher_daily[day] += flashes_today
        repo_total += flashes_today
        for _ in range(flashes_today):
          chosen = rng.choices(spec["versions"], weights=list(range(len(spec["versions"]), 0, -1)), k=1)[0]
          repo_versions[chosen] += 1
      flasher_by_repo[slug] = {
        "total": repo_total,
        "daily": repo_daily,
        "versions": repo_versions,
      }

  flasher = sort_flasher_stats({
    "total_flashes": sum(flasher_daily.values()),
    "daily": flasher_daily,
    "by_repo": flasher_by_repo,
  })

  profile_daily: dict[str, int] = {}
  for day in dates:
    base_views = rng.randint(8, 38)
    profile_daily[day] = base_views * 2 if rng.random() < 0.08 else base_views
  profile_total = sum(profile_daily.values())
  profile_views = sort_profile_views({
    "total_views": profile_total,
    "daily": profile_daily,
    "by_user": {
      "nicholaswilde": {
        "total": profile_total,
        "daily": profile_daily,
      }
    },
  })

  return {
    "title": "GitHub Stats",
    "updated_at": utc_now_iso(),
    "repos": repos,
    "flasher": flasher,
    "profile_views": profile_views,
  }


def main(argv: list[str] | None = None) -> int:
  parser = argparse.ArgumentParser(description="Generate mock analytics data")
  parser.add_argument("--days", type=int, default=90, help="Number of historical days")
  parser.add_argument(
    "--passphrase",
    default=os.environ.get("DASHBOARD_PASSPHRASE", ""),
    help="Optional passphrase to encrypt output",
  )
  parser.add_argument(
    "--output",
    type=Path,
    default=DEFAULT_OUTPUT_PATH,
    help="Output JSON path (default: public/data/stats.json)",
  )
  args = parser.parse_args(argv)

  if args.days < 1:
    print("Error: --days must be >= 1", file=sys.stderr)
    return 1

  payload = generate_mock_data(days=args.days)
  passphrase = args.passphrase.strip()
  output_obj = encrypt_payload(payload, passphrase) if passphrase else payload

  args.output.parent.mkdir(parents=True, exist_ok=True)
  args.output.write_text(json.dumps(output_obj, indent=2) + "\n", encoding="utf-8")
  print(f"Generated mock stats at {args.output} ({len(payload['repos'])} repos, {args.days} days)")
  return 0


if __name__ == "__main__":
  raise SystemExit(main())
