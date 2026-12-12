"""Unit tests for scripts/collect.py, scripts/add_repo.py, and scripts/mock_data.py."""

from __future__ import annotations

import json
import sys
from pathlib import Path

import pytest

ROOT_DIR = Path(__file__).resolve().parent.parent
SCRIPTS_DIR = ROOT_DIR / "scripts"
if str(SCRIPTS_DIR) not in sys.path:
  sys.path.insert(0, str(SCRIPTS_DIR))

import add_repo
import collect
import mock_data


def test_filter_discovered_repos() -> None:
  raw = [
    {"name": "alpha", "full_name": "alice/alpha", "fork": False, "archived": False},
    {"name": "forked", "full_name": "alice/forked", "fork": True, "archived": False},
    {"name": "old", "full_name": "alice/old", "fork": False, "archived": True},
    {"name": "secret-notes", "full_name": "alice/secret-notes", "fork": False, "archived": False},
    {"name": "skip-full", "full_name": "alice/skip-full", "fork": False, "archived": False},
    {"name": "zeta", "full_name": "alice/zeta", "fork": False, "archived": False},
    {"name": "alpha", "full_name": "alice/alpha", "fork": False, "archived": False},
  ]
  cfg = {
    "exclude_forks": True,
    "exclude_archived": True,
    "exclude_repos": ["secret-notes", "Alice/Skip-Full"],
  }
  assert collect.filter_discovered_repos(raw, cfg) == ["alice/alpha", "alice/zeta"]

  cfg_keep = {
    "exclude_forks": False,
    "exclude_archived": False,
    "exclude_repos": [],
  }
  assert collect.filter_discovered_repos(raw, cfg_keep) == [
    "alice/alpha",
    "alice/forked",
    "alice/old",
    "alice/secret-notes",
    "alice/skip-full",
    "alice/zeta",
  ]


def test_merge_history_preserves_fields_and_sorts() -> None:
  existing = {
    "2026-01-03": {"stars": 12, "views": 40, "clones": 5},
    "2026-01-01": {"stars": 10, "views": 25},
  }
  updates = {
    "2026-01-02": {"stars": 11},
    "2026-01-03": {"stars": 15},
  }
  merged = collect.merge_history(existing, updates)
  assert list(merged.keys()) == ["2026-01-01", "2026-01-02", "2026-01-03"]
  assert merged["2026-01-03"] == {"stars": 15, "views": 40, "clones": 5}
  assert merged["2026-01-02"] == {"stars": 11}


def test_sort_flasher_stats() -> None:
  unsorted = {
    "total_flashes": 5,
    "daily": {"2026-01-03": 3, "2026-01-01": 2},
    "by_repo": {
      "owner/z-repo": {
        "total": 2,
        "daily": {"2026-01-03": 2},
        "versions": {"v1.0.0": 2},
      },
      "owner/a-repo": {
        "total": 3,
        "daily": {"2026-01-03": 1, "2026-01-01": 2},
        "versions": {"v2.0.0": 3},
      },
    },
  }
  sorted_stats = collect.sort_flasher_stats(unsorted)
  assert list(sorted_stats["daily"].keys()) == ["2026-01-01", "2026-01-03"]
  assert list(sorted_stats["by_repo"].keys()) == ["owner/a-repo", "owner/z-repo"]
  assert list(sorted_stats["by_repo"]["owner/a-repo"]["daily"].keys()) == [
    "2026-01-01",
    "2026-01-03",
  ]


def test_encrypt_decrypt_roundtrip() -> None:
  payload = {
    "title": "GitHub Stats",
    "updated_at": "2026-01-01T00:30:00Z",
    "repos": {"alice/demo": {"stars": 42}},
  }
  envelope = collect.encrypt_payload(payload, "correct-horse-battery-staple")
  assert envelope["encrypted"] is True
  assert envelope["kdf"] == "PBKDF2-SHA256"
  assert envelope["iterations"] == 250000

  decrypted = collect.decrypt_payload(envelope, "correct-horse-battery-staple")
  assert decrypted == payload

  with pytest.raises(ValueError):
    collect.decrypt_payload(envelope, "wrong-passphrase")


def test_add_repo_validation_and_dedup(tmp_path: Path) -> None:
  cfg_path = tmp_path / "config.json"
  cfg_path.write_text(
    json.dumps({"title": "GitHub Stats", "repos": ["alice/beta"]}, indent=2) + "\n",
    encoding="utf-8",
  )

  added = add_repo.add_repos(["alice/alpha", "Alice/Beta", "alice/gamma"], config_path=cfg_path)
  assert added == ["alice/alpha", "alice/gamma"]

  updated = json.loads(cfg_path.read_text(encoding="utf-8"))
  assert updated["repos"] == ["alice/alpha", "alice/beta", "alice/gamma"]

  with pytest.raises(ValueError):
    add_repo.add_repos(["invalid-slug"], config_path=cfg_path)

  assert add_repo.main(["--config", str(cfg_path), "bad/repo/extra"]) == 1


def test_mock_data_generation(tmp_path: Path) -> None:
  out_plain = tmp_path / "plain.json"
  assert mock_data.main(["--days", "30", "--output", str(out_plain)]) == 0
  plain = json.loads(out_plain.read_text(encoding="utf-8"))
  assert len(plain["repos"]) == 4
  assert "flasher" in plain
  first_repo = next(iter(plain["repos"].values()))
  assert len(first_repo["history"]) == 30

  out_enc = tmp_path / "enc.json"
  assert (
    mock_data.main(["--days", "14", "--passphrase", "test-secret", "--output", str(out_enc)])
    == 0
  )
  enc = json.loads(out_enc.read_text(encoding="utf-8"))
  assert enc["encrypted"] is True
  decrypted = collect.decrypt_payload(enc, "test-secret")
  assert len(decrypted["repos"]) == 4


def test_default_paths() -> None:
  assert collect.DEFAULT_OUTPUT_PATH == ROOT_DIR / "public" / "data" / "stats.json"
  assert collect.DEFAULT_CONFIG_PATH == ROOT_DIR / "config.json"
