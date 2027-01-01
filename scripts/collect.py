#!/usr/bin/env python3
"""Collect GitHub repository analytics and optional flasher stats."""

from __future__ import annotations

import argparse
import base64
import json
import os
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
from collections import Counter
from concurrent.futures import ThreadPoolExecutor, as_completed
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

from cryptography.exceptions import InvalidTag
from cryptography.hazmat.primitives import hashes
from cryptography.hazmat.primitives.ciphers.aead import AESGCM
from cryptography.hazmat.primitives.kdf.pbkdf2 import PBKDF2HMAC

ROOT_DIR = Path(__file__).resolve().parent.parent
DEFAULT_CONFIG_PATH = ROOT_DIR / "config.json"
DEFAULT_OUTPUT_PATH = ROOT_DIR / "public" / "data" / "stats.json"

GITHUB_API = "https://api.github.com"
API_VERSION = "2022-11-28"
PBKDF2_ITERATIONS = 250000
SALT_BYTES = 16
IV_BYTES = 12
KEY_BYTES = 32
DEFAULT_MAX_RETRIES = 3
DEFAULT_BACKOFF_BASE = 1.0
DEFAULT_MAX_RETRY_DELAY = 60.0
DEFAULT_WORKERS = 4


class AuthError(Exception):
  """Raised on HTTP 401 authentication failures."""


class ApiError(Exception):
  """Raised on non-2xx HTTP responses."""

  def __init__(self, status: int, message: str) -> None:
    super().__init__(f"HTTP {status}: {message}")
    self.status = status
    self.message = message


def utc_now_iso() -> str:
  return datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def utc_today() -> str:
  return datetime.now(timezone.utc).strftime("%Y-%m-%d")


def filter_discovered_repos(
  raw_repos: list[dict[str, Any]], auto_cfg: dict[str, Any]
) -> list[str]:
  """Filter discovered GitHub repositories according to auto_discover config."""
  exclude_forks = auto_cfg.get("exclude_forks", True)
  exclude_archived = auto_cfg.get("exclude_archived", True)
  exclude_set = {
    str(item).strip().lower()
    for item in auto_cfg.get("exclude_repos", [])
    if str(item).strip()
  }

  selected: set[str] = set()
  for repo in raw_repos:
    full_name = repo.get("full_name")
    if not full_name:
      continue
    short_name = repo.get("name") or full_name.split("/")[-1]
    if exclude_forks and repo.get("fork"):
      continue
    if exclude_archived and repo.get("archived"):
      continue
    if full_name.lower() in exclude_set or short_name.lower() in exclude_set:
      continue
    selected.add(full_name)

  return sorted(selected, key=str.lower)


def sort_history(history: dict[str, dict[str, Any]]) -> dict[str, dict[str, Any]]:
  """Return history dict with date keys sorted chronologically."""
  return {day: dict(history[day]) for day in sorted(history.keys())}


def merge_history(
  existing: dict[str, dict[str, Any]], updates: dict[str, dict[str, Any]]
) -> dict[str, dict[str, Any]]:
  """Non-destructively merge day metrics and sort chronologically."""
  merged: dict[str, dict[str, Any]] = {
    day: dict(values) for day, values in existing.items()
  }
  for day, fields in updates.items():
    current = dict(merged.get(day, {}))
    current.update(fields)
    merged[day] = current
  return sort_history(merged)


def sort_flasher_stats(flasher: dict[str, Any]) -> dict[str, Any]:
  """Normalize flasher stats with chronologically sorted daily keys."""
  daily = {day: flasher["daily"][day] for day in sorted(flasher.get("daily", {}).keys())}
  by_repo: dict[str, Any] = {}
  for repo_name in sorted(flasher.get("by_repo", {}).keys(), key=str.lower):
    entry = dict(flasher["by_repo"][repo_name])
    entry["daily"] = {
      day: entry["daily"][day] for day in sorted(entry.get("daily", {}).keys())
    }
    entry["versions"] = dict(entry.get("versions", {}))
    by_repo[repo_name] = entry

  return {
    "total_flashes": int(flasher.get("total_flashes", 0)),
    "daily": daily,
    "by_repo": by_repo,
  }


def sort_profile_views(profile_views: dict[str, Any]) -> dict[str, Any]:
  """Normalize profile views stats with chronologically sorted daily keys."""
  daily = {
    day: int(profile_views["daily"][day])
    for day in sorted(profile_views.get("daily", {}).keys())
  }
  by_user: dict[str, Any] = {}
  for username in sorted(profile_views.get("by_user", {}).keys(), key=str.lower):
    entry = profile_views["by_user"][username]
    by_user[username] = {
      "total": int(entry.get("total", 0)),
      "daily": {day: int(entry["daily"][day]) for day in sorted(entry.get("daily", {}).keys())},
    }

  return {
    "total_views": int(profile_views.get("total_views", 0)),
    "daily": daily,
    "by_user": by_user,
  }


def _derive_key(passphrase: str, salt: bytes, iterations: int = PBKDF2_ITERATIONS) -> bytes:
  kdf = PBKDF2HMAC(
    algorithm=hashes.SHA256(),
    length=KEY_BYTES,
    salt=salt,
    iterations=iterations,
  )
  return kdf.derive(passphrase.encode("utf-8"))


def encrypt_payload(
  data: dict[str, Any],
  passphrase: str,
  title: str | None = None,
  updated_at: str | None = None,
) -> dict[str, Any]:
  """Encrypt stats payload into a Web-Crypto-compatible AES-256-GCM envelope."""
  if not passphrase:
    raise ValueError("Passphrase must not be empty")

  salt = os.urandom(SALT_BYTES)
  iv = os.urandom(IV_BYTES)
  key = _derive_key(passphrase, salt, PBKDF2_ITERATIONS)
  plaintext = json.dumps(data, separators=(",", ":")).encode("utf-8")
  ciphertext = AESGCM(key).encrypt(iv, plaintext, None)

  return {
    "encrypted": True,
    "title": title if title is not None else data.get("title", "GitHub Stats"),
    "updated_at": updated_at if updated_at is not None else data.get("updated_at", utc_now_iso()),
    "kdf": "PBKDF2-SHA256",
    "iterations": PBKDF2_ITERATIONS,
    "salt": base64.b64encode(salt).decode("ascii"),
    "iv": base64.b64encode(iv).decode("ascii"),
    "ciphertext": base64.b64encode(ciphertext).decode("ascii"),
  }


def decrypt_payload(envelope: dict[str, Any], passphrase: str) -> dict[str, Any]:
  """Decrypt an AES-256-GCM envelope created by encrypt_payload."""
  if not envelope.get("encrypted"):
    raise ValueError("Payload is not encrypted")
  if envelope.get("kdf") != "PBKDF2-SHA256":
    raise ValueError(f"Unsupported KDF: {envelope.get('kdf')}")

  try:
    salt = base64.b64decode(envelope["salt"])
    iv = base64.b64decode(envelope["iv"])
    ciphertext = base64.b64decode(envelope["ciphertext"])
    iterations = int(envelope.get("iterations", PBKDF2_ITERATIONS))
    key = _derive_key(passphrase, salt, iterations)
    plaintext = AESGCM(key).decrypt(iv, ciphertext, None)
    return json.loads(plaintext.decode("utf-8"))
  except (InvalidTag, KeyError, TypeError, ValueError, json.JSONDecodeError) as exc:
    raise ValueError("Failed to decrypt payload: invalid passphrase or corrupted data") from exc


def _get_header(headers: Any, name: str) -> str | None:
  if not headers:
    return None
  target = name.lower()
  for key, value in headers.items():
    if key.lower() == target:
      return str(value).strip()
  return None


def _is_retryable_http_error(status: int, headers: Any, body: str) -> bool:
  if status == 429 or 500 <= status < 600:
    return True
  if status == 403:
    return (
      _get_header(headers, "Retry-After") is not None
      or _get_header(headers, "X-RateLimit-Remaining") == "0"
      or "rate limit" in body.lower()
    )
  return False


def _retry_delay(
  attempt: int,
  status: int,
  headers: Any,
  backoff_base: float,
  max_delay: float,
) -> float:
  retry_after = _get_header(headers, "Retry-After")
  if retry_after is not None:
    try:
      return min(max(0.0, float(retry_after)), max_delay)
    except ValueError:
      pass

  if status in (403, 429):
    remaining = _get_header(headers, "X-RateLimit-Remaining")
    reset = _get_header(headers, "X-RateLimit-Reset")
    if reset is not None and (remaining is None or remaining == "0"):
      try:
        return min(max(0.0, float(reset) - time.time()), max_delay)
      except ValueError:
        pass

  return min(backoff_base * (2**attempt), max_delay)


def http_get_json(
  url_or_path: str,
  token: str | None = None,
  accept: str = "application/vnd.github+json",
  is_github: bool = True,
  max_retries: int = DEFAULT_MAX_RETRIES,
  backoff_base: float = DEFAULT_BACKOFF_BASE,
  max_retry_delay: float = DEFAULT_MAX_RETRY_DELAY,
) -> Any:
  """Execute an HTTP GET request and return parsed JSON with bounded retries."""
  url = (
    url_or_path
    if url_or_path.startswith("http://") or url_or_path.startswith("https://")
    else f"{GITHUB_API}{url_or_path}"
  )
  headers = {
    "Accept": accept,
    "User-Agent": "gh-stats-collector",
  }
  if is_github:
    headers["X-GitHub-Api-Version"] = API_VERSION
  if token:
    headers["Authorization"] = f"Bearer {token}"

  attempts = max(0, max_retries)
  for attempt in range(attempts + 1):
    req = urllib.request.Request(url, headers=headers, method="GET")
    try:
      with urllib.request.urlopen(req, timeout=30) as resp:
        raw = resp.read().decode("utf-8")
        return json.loads(raw) if raw else None
    except urllib.error.HTTPError as exc:
      body = exc.read().decode("utf-8", errors="replace")[:300]
      if exc.code == 401:
        raise AuthError(f"Authentication failed for {url}: {body}") from exc
      if attempt < attempts and _is_retryable_http_error(exc.code, exc.headers, body):
        delay = _retry_delay(attempt, exc.code, exc.headers, backoff_base, max_retry_delay)
        time.sleep(delay)
        continue
      raise ApiError(exc.code, body) from exc
    except (urllib.error.URLError, TimeoutError) as exc:
      if attempt < attempts:
        delay = _retry_delay(attempt, 0, None, backoff_base, max_retry_delay)
        time.sleep(delay)
        continue
      raise ApiError(0, str(getattr(exc, "reason", exc))) from exc


def github_get_paginated(
  path: str,
  token: str | None = None,
  accept: str = "application/vnd.github+json",
) -> list[Any]:
  """Fetch all pages of a GitHub REST list endpoint."""
  items: list[Any] = []
  sep = "&" if "?" in path else "?"
  page = 1
  while True:
    page_data = http_get_json(
      f"{path}{sep}per_page=100&page={page}",
      token=token,
      accept=accept,
      is_github=True,
    )
    if not isinstance(page_data, list) or not page_data:
      break
    items.extend(page_data)
    if len(page_data) < 100:
      break
    page += 1
  return items


def discover_repos(auto_cfg: dict[str, Any], token: str | None) -> list[str]:
  """Discover repositories for the configured GitHub account."""
  if not auto_cfg.get("enabled"):
    return []

  include_private = bool(auto_cfg.get("include_private", False))
  if include_private:
    endpoint = "/user/repos?affiliation=owner"
  else:
    username = auto_cfg.get("username", "").strip()
    if not username:
      raise ValueError("auto_discover.username is required when include_private is false")
    endpoint = f"/users/{urllib.parse.quote(username)}/repos?type=owner"

  raw_repos = github_get_paginated(endpoint, token=token)
  return filter_discovered_repos(raw_repos, auto_cfg)


def collect_repo(
  repo_slug: str,
  token: str | None,
  existing_repo: dict[str, Any] | None = None,
  today: str | None = None,
  backfill_stars: bool = False,
) -> dict[str, Any]:
  """Collect metadata, releases, traffic, and optional star history for one repo."""
  today_str = today or utc_today()
  prev = existing_repo or {}

  meta = http_get_json(f"/repos/{repo_slug}", token=token)
  raw_releases = github_get_paginated(f"/repos/{repo_slug}/releases", token=token)

  releases: list[dict[str, Any]] = []
  total_downloads = 0
  for rel in raw_releases:
    assets: list[dict[str, Any]] = []
    rel_downloads = 0
    for asset in rel.get("assets", []):
      dl_count = int(asset.get("download_count", 0))
      rel_downloads += dl_count
      assets.append({
        "name": asset.get("name", ""),
        "downloads": dl_count,
      })
    total_downloads += rel_downloads
    published = rel.get("published_at") or rel.get("created_at") or ""
    releases.append({
      "tag": rel.get("tag_name", ""),
      "name": rel.get("name") or rel.get("tag_name", ""),
      "published_at": published[:10],
      "downloads": rel_downloads,
      "assets": assets,
    })

  stars = int(meta.get("stargazers_count", 0))
  forks = int(meta.get("forks_count", 0))
  open_issues = int(meta.get("open_issues_count", 0))

  updates: dict[str, dict[str, Any]] = {
    today_str: {
      "stars": stars,
      "forks": forks,
      "open_issues": open_issues,
      "downloads": total_downloads,
    }
  }

  # Traffic endpoints (views, clones, referrers, paths)
  try:
    views_resp = http_get_json(f"/repos/{repo_slug}/traffic/views", token=token)
    for item in (views_resp or {}).get("views", []):
      day = str(item.get("timestamp", ""))[:10]
      if day:
        updates.setdefault(day, {})["views"] = int(item.get("count", 0))
        updates[day]["unique_views"] = int(item.get("uniques", 0))
  except ApiError as exc:
    print(f"Warning: traffic/views failed for {repo_slug}: {exc}", file=sys.stderr)

  try:
    clones_resp = http_get_json(f"/repos/{repo_slug}/traffic/clones", token=token)
    for item in (clones_resp or {}).get("clones", []):
      day = str(item.get("timestamp", ""))[:10]
      if day:
        updates.setdefault(day, {})["clones"] = int(item.get("count", 0))
        updates[day]["unique_clones"] = int(item.get("uniques", 0))
  except ApiError as exc:
    print(f"Warning: traffic/clones failed for {repo_slug}: {exc}", file=sys.stderr)

  referrers = prev.get("referrers", [])
  try:
    ref_resp = http_get_json(f"/repos/{repo_slug}/traffic/popular/referrers", token=token)
    if isinstance(ref_resp, list):
      referrers = [
        {
          "referrer": r.get("referrer", ""),
          "count": int(r.get("count", 0)),
          "uniques": int(r.get("uniques", 0)),
        }
        for r in ref_resp
      ]
  except ApiError as exc:
    print(f"Warning: traffic/popular/referrers failed for {repo_slug}: {exc}", file=sys.stderr)

  paths = prev.get("paths", [])
  try:
    paths_resp = http_get_json(f"/repos/{repo_slug}/traffic/popular/paths", token=token)
    if isinstance(paths_resp, list):
      paths = [
        {
          "path": p.get("path", ""),
          "title": p.get("title", ""),
          "count": int(p.get("count", 0)),
          "uniques": int(p.get("uniques", 0)),
        }
        for p in paths_resp
      ]
  except ApiError as exc:
    print(f"Warning: traffic/popular/paths failed for {repo_slug}: {exc}", file=sys.stderr)

  if backfill_stars:
    try:
      stargazers = github_get_paginated(
        f"/repos/{repo_slug}/stargazers",
        token=token,
        accept="application/vnd.github.star+json",
      )
      counts_by_day: Counter[str] = Counter()
      for entry in stargazers:
        day = str(entry.get("starred_at", ""))[:10]
        if day:
          counts_by_day[day] += 1
      cumulative = 0
      for day in sorted(counts_by_day.keys()):
        cumulative += counts_by_day[day]
        updates.setdefault(day, {})["stars"] = cumulative
    except ApiError as exc:
      print(f"Warning: star backfill failed for {repo_slug}: {exc}", file=sys.stderr)

  merged_history = merge_history(prev.get("history", {}), updates)

  return {
    "full_name": meta.get("full_name", repo_slug),
    "description": meta.get("description") or "",
    "language": meta.get("language") or "",
    "html_url": meta.get("html_url") or f"https://github.com/{repo_slug}",
    "stars": stars,
    "forks": forks,
    "open_issues": open_issues,
    "total_downloads": total_downloads,
    "history": merged_history,
    "referrers": referrers,
    "paths": paths,
    "releases": releases,
  }


def fetch_flasher_stats(url: str, token: str | None = None) -> dict[str, Any]:
  """Fetch flasher stats from the Cloudflare Worker /stats endpoint."""
  raw = http_get_json(
    url,
    token=token,
    accept="application/json",
    is_github=False,
  )
  if not isinstance(raw, dict):
    raise ValueError("Flasher stats endpoint returned non-object JSON")
  result = sort_flasher_stats(raw)
  if isinstance(raw.get("profile_views"), dict):
    result["profile_views"] = sort_profile_views(raw["profile_views"])
  return result


def load_existing_stats(output_path: Path, passphrase: str | None) -> dict[str, Any]:
  """Load existing stats.json, decrypting if encrypted."""
  if not output_path.exists():
    return {}
  raw = json.loads(output_path.read_text(encoding="utf-8"))
  if raw.get("encrypted"):
    if not passphrase:
      raise ValueError("Existing stats.json is encrypted; DASHBOARD_PASSPHRASE is required")
    return decrypt_payload(raw, passphrase)
  return raw


def main(argv: list[str] | None = None) -> int:
  parser = argparse.ArgumentParser(description="Collect GitHub analytics into public/data/stats.json")
  parser.add_argument(
    "--backfill-stars",
    action="store_true",
    help="Backfill historical cumulative star counts from stargazer timestamps",
  )
  parser.add_argument(
    "--prune",
    action="store_true",
    help="Remove repositories from stats.json not present in resolved target repositories",
  )
  parser.add_argument(
    "--config",
    type=Path,
    default=DEFAULT_CONFIG_PATH,
    help="Path to config.json",
  )
  parser.add_argument(
    "--output",
    type=Path,
    default=DEFAULT_OUTPUT_PATH,
    help="Path to output stats.json",
  )
  parser.add_argument(
    "--workers",
    type=int,
    default=DEFAULT_WORKERS,
    help=f"Number of concurrent repository workers (default: {DEFAULT_WORKERS})",
  )
  args = parser.parse_args(argv)

  if args.workers < 1:
    print("Error: --workers must be >= 1", file=sys.stderr)
    return 1

  if not args.config.exists():
    print(f"Error: config file not found: {args.config}", file=sys.stderr)
    return 1

  config = json.loads(args.config.read_text(encoding="utf-8"))
  token = os.environ.get("GH_TOKEN", "").strip() or None
  passphrase = os.environ.get("DASHBOARD_PASSPHRASE", "").strip() or None
  flasher_url = os.environ.get("FLASHER_STATS_URL", "").strip() or None
  flasher_token = os.environ.get("FLASHER_STATS_TOKEN", "").strip() or None

  try:
    existing_data = load_existing_stats(args.output, passphrase)
  except Exception as exc:
    print(f"Error loading existing stats: {exc}", file=sys.stderr)
    return 1

  existing_repos = existing_data.get("repos", {})

  target_repos: set[str] = set(config.get("repos", []))
  discovery_succeeded = True
  try:
    discovered = discover_repos(config.get("auto_discover", {}), token)
    target_repos.update(discovered)
  except AuthError as exc:
    print(f"Authentication error during repo discovery: {exc}", file=sys.stderr)
    return 1
  except Exception as exc:
    discovery_succeeded = False
    print(f"Warning: repo discovery failed: {exc}", file=sys.stderr)

  ordered_repos = sorted(target_repos, key=str.lower)
  if args.prune and not discovery_succeeded:
    print("Warning: skipping --prune because repo discovery failed", file=sys.stderr)

  collected_repos: dict[str, Any] = (
    {k: v for k, v in existing_repos.items() if k in target_repos}
    if args.prune and discovery_succeeded
    else dict(existing_repos)
  )
  today = utc_today()
  failures = 0

  if ordered_repos:
    max_workers = min(args.workers, len(ordered_repos))
    with ThreadPoolExecutor(max_workers=max_workers) as executor:
      future_to_slug = {
        executor.submit(
          collect_repo,
          slug,
          token=token,
          existing_repo=existing_repos.get(slug),
          today=today,
          backfill_stars=args.backfill_stars,
        ): slug
        for slug in ordered_repos
      }
      for future in as_completed(future_to_slug):
        slug = future_to_slug[future]
        try:
          collected_repos[slug] = future.result()
        except AuthError as exc:
          for pending in future_to_slug:
            pending.cancel()
          print(f"Authentication error collecting {slug}: {exc}", file=sys.stderr)
          return 1
        except Exception as exc:
          failures += 1
          print(f"Warning: failed to collect {slug}: {exc}", file=sys.stderr)

  if ordered_repos and failures == len(ordered_repos):
    print("Error: all repositories failed to collect.", file=sys.stderr)
    return 1

  updated_at = utc_now_iso()
  title = config.get("title", "GitHub Stats")
  payload: dict[str, Any] = {
    "title": title,
    "updated_at": updated_at,
    "repos": {k: collected_repos[k] for k in sorted(collected_repos.keys(), key=str.lower)},
  }

  if "flasher" in existing_data:
    payload["flasher"] = sort_flasher_stats(existing_data["flasher"])

  if "profile_views" in existing_data:
    payload["profile_views"] = sort_profile_views(existing_data["profile_views"])

  if flasher_url:
    try:
      worker_stats = dict(fetch_flasher_stats(flasher_url, token=flasher_token))
      profile_views = worker_stats.pop("profile_views", None)
      payload["flasher"] = sort_flasher_stats(worker_stats)
      if isinstance(profile_views, dict):
        payload["profile_views"] = sort_profile_views(profile_views)
    except Exception as exc:
      print(f"Warning: failed to fetch flasher stats: {exc}", file=sys.stderr)

  output_obj = (
    encrypt_payload(payload, passphrase, title=title, updated_at=updated_at)
    if passphrase
    else payload
  )

  args.output.parent.mkdir(parents=True, exist_ok=True)
  args.output.write_text(json.dumps(output_obj, indent=2) + "\n", encoding="utf-8")
  print(f"Wrote {args.output} ({len(payload['repos'])} repos)")
  return 0


if __name__ == "__main__":
  raise SystemExit(main())
