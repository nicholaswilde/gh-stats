"""Unit tests for scripts/collect.py, scripts/add_repo.py, and scripts/mock_data.py."""

from __future__ import annotations

import io
import json
import runpy
import sys
import threading
import urllib.error
import urllib.request
from pathlib import Path
from typing import Any

import pytest

ROOT_DIR = Path(__file__).resolve().parent.parent
SCRIPTS_DIR = ROOT_DIR / "scripts"
if str(SCRIPTS_DIR) not in sys.path:
  sys.path.insert(0, str(SCRIPTS_DIR))

import add_repo
import collect
import mock_data


class _DummyResponse:
  def __init__(self, body: bytes) -> None:
    self._body = body

  def __enter__(self) -> _DummyResponse:
    return self

  def __exit__(self, exc_type: Any, exc: Any, tb: Any) -> bool:
    return False

  def read(self) -> bytes:
    return self._body


def _clear_collect_env(monkeypatch: pytest.MonkeyPatch) -> None:
  for var in ("GH_TOKEN", "DASHBOARD_PASSPHRASE", "FLASHER_STATS_URL", "FLASHER_STATS_TOKEN"):
    monkeypatch.delenv(var, raising=False)


def test_filter_discovered_repos() -> None:
  raw = [
    {"name": "nameless"},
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


def test_sort_profile_views() -> None:
  unsorted = {
    "total_views": "15",
    "daily": {"2026-01-03": "10", "2026-01-01": 5},
    "by_user": {
      "Zoe": {"total": 4, "daily": {"2026-01-03": 4}},
      "alice": {"total": "11", "daily": {"2026-01-03": 6, "2026-01-01": 5}},
    },
  }
  sorted_pv = collect.sort_profile_views(unsorted)
  assert sorted_pv["total_views"] == 15
  assert list(sorted_pv["daily"].keys()) == ["2026-01-01", "2026-01-03"]
  assert list(sorted_pv["by_user"].keys()) == ["alice", "Zoe"]
  assert list(sorted_pv["by_user"]["alice"]["daily"].keys()) == ["2026-01-01", "2026-01-03"]
  assert sorted_pv["by_user"]["alice"]["total"] == 11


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
  assert "profile_views" in plain
  assert len(plain["profile_views"]["daily"]) == 30
  assert plain["profile_views"]["total_views"] == sum(plain["profile_views"]["daily"].values())
  assert "nicholaswilde" in plain["profile_views"]["by_user"]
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


def test_add_repo_creates_missing_config_and_main_cli(
  tmp_path: Path, capsys: pytest.CaptureFixture[str]
) -> None:
  cfg_path = tmp_path / "nested" / "config.json"
  added = add_repo.add_repos(["alice/new"], config_path=cfg_path)
  assert added == ["alice/new"]
  created = json.loads(cfg_path.read_text(encoding="utf-8"))
  assert created == {"title": "GitHub Stats", "repos": ["alice/new"]}

  assert add_repo.main(["--config", str(cfg_path), "alice/second"]) == 0
  assert "Added: alice/second" in capsys.readouterr().out

  assert add_repo.main(["--config", str(cfg_path), "Alice/Second"]) == 0
  assert "No new repositories added." in capsys.readouterr().out


def test_mock_data_invalid_days(tmp_path: Path, capsys: pytest.CaptureFixture[str]) -> None:
  rc = mock_data.main(["--days", "0", "--output", str(tmp_path / "out.json")])
  assert rc == 1
  assert "--days must be >= 1" in capsys.readouterr().err


def test_api_error_and_utc_today() -> None:
  err = collect.ApiError(404, "Not Found")
  assert err.status == 404
  assert err.message == "Not Found"
  assert str(err) == "HTTP 404: Not Found"

  today = collect.utc_today()
  assert len(today) == 10
  assert today.count("-") == 2


def test_encrypt_decrypt_error_cases() -> None:
  with pytest.raises(ValueError, match="Passphrase must not be empty"):
    collect.encrypt_payload({}, "")

  with pytest.raises(ValueError, match="Payload is not encrypted"):
    collect.decrypt_payload({"encrypted": False}, "pw")

  with pytest.raises(ValueError, match="Unsupported KDF"):
    collect.decrypt_payload({"encrypted": True, "kdf": "scrypt"}, "pw")


def test_http_get_json_success_and_headers(monkeypatch: pytest.MonkeyPatch) -> None:
  captured: list[urllib.request.Request] = []

  def fake_urlopen(req: urllib.request.Request, timeout: int = 30) -> _DummyResponse:
    captured.append(req)
    if req.full_url.endswith("/demo"):
      return _DummyResponse(b'{"ok": true}')
    return _DummyResponse(b"")

  monkeypatch.setattr(urllib.request, "urlopen", fake_urlopen)

  res = collect.http_get_json("/repos/alice/demo", token="secret", is_github=True)
  assert res == {"ok": True}
  req = captured[0]
  assert req.full_url == "https://api.github.com/repos/alice/demo"
  assert req.get_header("Authorization") == "Bearer secret"
  assert req.get_header("X-github-api-version") == collect.API_VERSION

  res_empty = collect.http_get_json(
    "https://worker.example/stats",
    token=None,
    accept="application/json",
    is_github=False,
  )
  assert res_empty is None
  req2 = captured[1]
  assert req2.full_url == "https://worker.example/stats"
  assert req2.get_header("Authorization") is None
  assert req2.get_header("X-github-api-version") is None


def test_http_get_json_errors(monkeypatch: pytest.MonkeyPatch) -> None:
  sleeps: list[float] = []
  monkeypatch.setattr(collect.time, "sleep", sleeps.append)

  def raise_401(req: urllib.request.Request, timeout: int = 30) -> Any:
    raise urllib.error.HTTPError(
      req.full_url, 401, "Unauthorized", {}, io.BytesIO(b"bad token")  # type: ignore[arg-type]
    )

  monkeypatch.setattr(urllib.request, "urlopen", raise_401)
  with pytest.raises(collect.AuthError, match="Authentication failed"):
    collect.http_get_json("/repos/alice/demo", token="bad")
  assert sleeps == []

  def raise_403(req: urllib.request.Request, timeout: int = 30) -> Any:
    raise urllib.error.HTTPError(
      req.full_url, 403, "Forbidden", {}, io.BytesIO(b"rate limited")  # type: ignore[arg-type]
    )

  sleeps.clear()
  monkeypatch.setattr(urllib.request, "urlopen", raise_403)
  with pytest.raises(collect.ApiError) as exc_info:
    collect.http_get_json("/repos/alice/demo")
  assert exc_info.value.status == 403
  assert "rate limited" in exc_info.value.message
  assert len(sleeps) == collect.DEFAULT_MAX_RETRIES

  def raise_url_err(req: urllib.request.Request, timeout: int = 30) -> Any:
    raise urllib.error.URLError("dns error")

  sleeps.clear()
  monkeypatch.setattr(urllib.request, "urlopen", raise_url_err)
  with pytest.raises(collect.ApiError) as url_exc:
    collect.http_get_json("/repos/alice/demo")
  assert url_exc.value.status == 0
  assert "dns error" in url_exc.value.message
  assert len(sleeps) == collect.DEFAULT_MAX_RETRIES


def test_http_get_json_retries_transient_5xx_and_network_errors(
  monkeypatch: pytest.MonkeyPatch,
) -> None:
  sleeps: list[float] = []
  monkeypatch.setattr(collect.time, "sleep", sleeps.append)

  outcomes_5xx: list[Any] = [
    urllib.error.HTTPError("https://api.github.com/demo", 502, "Bad Gateway", {}, io.BytesIO(b"bad gw")),  # type: ignore[arg-type]
    urllib.error.HTTPError("https://api.github.com/demo", 503, "Unavailable", {}, io.BytesIO(b"busy")),  # type: ignore[arg-type]
    _DummyResponse(b'{"recovered": true}'),
  ]

  def fake_urlopen_5xx(req: urllib.request.Request, timeout: int = 30) -> Any:
    item = outcomes_5xx.pop(0)
    if isinstance(item, Exception):
      raise item
    return item

  monkeypatch.setattr(urllib.request, "urlopen", fake_urlopen_5xx)
  assert collect.http_get_json("/demo") == {"recovered": True}
  assert sleeps == [1.0, 2.0]

  sleeps.clear()
  outcomes_net: list[Any] = [
    urllib.error.URLError("temporary failure"),
    TimeoutError("timed out"),
    _DummyResponse(b'{"ok": 1}'),
  ]

  def fake_urlopen_net(req: urllib.request.Request, timeout: int = 30) -> Any:
    item = outcomes_net.pop(0)
    if isinstance(item, Exception):
      raise item
    return item

  monkeypatch.setattr(urllib.request, "urlopen", fake_urlopen_net)
  assert collect.http_get_json("/demo") == {"ok": 1}
  assert sleeps == [1.0, 2.0]

  sleeps.clear()
  calls = 0

  def always_500(req: urllib.request.Request, timeout: int = 30) -> Any:
    nonlocal calls
    calls += 1
    raise urllib.error.HTTPError(
      req.full_url, 500, "Internal Server Error", {}, io.BytesIO(b"server err")  # type: ignore[arg-type]
    )

  monkeypatch.setattr(urllib.request, "urlopen", always_500)
  with pytest.raises(collect.ApiError) as err_500:
    collect.http_get_json("/demo", max_retries=2)
  assert err_500.value.status == 500
  assert calls == 3
  assert sleeps == [1.0, 2.0]


def test_http_get_json_retries_rate_limit_headers_and_skips_non_retryable(
  monkeypatch: pytest.MonkeyPatch,
) -> None:
  sleeps: list[float] = []
  monkeypatch.setattr(collect.time, "sleep", sleeps.append)
  monkeypatch.setattr(collect.time, "time", lambda: 1000.0)

  # 429 with Retry-After header
  outcomes_429: list[Any] = [
    urllib.error.HTTPError(
      "https://api.github.com/demo", 429, "Too Many", {"Retry-After": "5"}, io.BytesIO(b"slow down")  # type: ignore[arg-type]
    ),
    _DummyResponse(b'{"ok": "429"}'),
  ]
  monkeypatch.setattr(
    urllib.request,
    "urlopen",
    lambda req, timeout=30: (_ for _ in ()).throw(outcomes_429.pop(0))
    if isinstance(outcomes_429[0], Exception)
    else outcomes_429.pop(0),
  )
  assert collect.http_get_json("/demo") == {"ok": "429"}
  assert sleeps == [5.0]

  # 403 with X-RateLimit-Remaining: 0 and X-RateLimit-Reset
  sleeps.clear()
  outcomes_reset: list[Any] = [
    urllib.error.HTTPError(
      "https://api.github.com/demo",
      403,
      "Forbidden",
      {"X-RateLimit-Remaining": "0", "X-RateLimit-Reset": "1012"},  # type: ignore[arg-type]
      io.BytesIO(b"quota exhausted"),
    ),
    _DummyResponse(b'{"ok": "reset"}'),
  ]
  monkeypatch.setattr(
    urllib.request,
    "urlopen",
    lambda req, timeout=30: (_ for _ in ()).throw(outcomes_reset.pop(0))
    if isinstance(outcomes_reset[0], Exception)
    else outcomes_reset.pop(0),
  )
  assert collect.http_get_json("/demo") == {"ok": "reset"}
  assert sleeps == [12.0]

  # 403 with Retry-After clamped to max_retry_delay
  sleeps.clear()
  outcomes_clamp: list[Any] = [
    urllib.error.HTTPError(
      "https://api.github.com/demo", 403, "Forbidden", {"Retry-After": "999"}, io.BytesIO(b"wait")  # type: ignore[arg-type]
    ),
    _DummyResponse(b'{"ok": "clamp"}'),
  ]
  monkeypatch.setattr(
    urllib.request,
    "urlopen",
    lambda req, timeout=30: (_ for _ in ()).throw(outcomes_clamp.pop(0))
    if isinstance(outcomes_clamp[0], Exception)
    else outcomes_clamp.pop(0),
  )
  assert collect.http_get_json("/demo") == {"ok": "clamp"}
  assert sleeps == [collect.DEFAULT_MAX_RETRY_DELAY]

  # 403 with invalid Retry-After and invalid X-RateLimit-Reset falls back to exponential backoff
  sleeps.clear()
  outcomes_invalid: list[Any] = [
    urllib.error.HTTPError(
      "https://api.github.com/demo",
      403,
      "Forbidden",
      {"Retry-After": "invalid", "X-RateLimit-Remaining": "0", "X-RateLimit-Reset": "bogus"},  # type: ignore[arg-type]
      io.BytesIO(b"wait"),
    ),
    _DummyResponse(b'{"ok": "fallback"}'),
  ]
  monkeypatch.setattr(
    urllib.request,
    "urlopen",
    lambda req, timeout=30: (_ for _ in ()).throw(outcomes_invalid.pop(0))
    if isinstance(outcomes_invalid[0], Exception)
    else outcomes_invalid.pop(0),
  )
  assert collect.http_get_json("/demo") == {"ok": "fallback"}
  assert sleeps == [1.0]

  # 404 fails fast (1 call, 0 sleeps)
  sleeps.clear()
  calls_404 = 0

  def raise_404(req: urllib.request.Request, timeout: int = 30) -> Any:
    nonlocal calls_404
    calls_404 += 1
    raise urllib.error.HTTPError(req.full_url, 404, "Not Found", {}, io.BytesIO(b"missing"))  # type: ignore[arg-type]

  monkeypatch.setattr(urllib.request, "urlopen", raise_404)
  with pytest.raises(collect.ApiError) as err_404:
    collect.http_get_json("/demo")
  assert err_404.value.status == 404
  assert calls_404 == 1
  assert sleeps == []

  # Permission 403 fails fast (1 call, 0 sleeps)
  sleeps.clear()
  calls_perm = 0

  def raise_perm_403(req: urllib.request.Request, timeout: int = 30) -> Any:
    nonlocal calls_perm
    calls_perm += 1
    raise urllib.error.HTTPError(
      req.full_url,
      403,
      "Forbidden",
      {"X-RateLimit-Remaining": "4999"},  # type: ignore[arg-type]
      io.BytesIO(b"Must have push access"),
    )

  monkeypatch.setattr(urllib.request, "urlopen", raise_perm_403)
  with pytest.raises(collect.ApiError) as err_perm:
    collect.http_get_json("/demo")
  assert err_perm.value.status == 403
  assert calls_perm == 1
  assert sleeps == []

  # 401 with Retry-After fails fast with AuthError (1 call, 0 sleeps)
  sleeps.clear()
  calls_401 = 0

  def raise_401_retry(req: urllib.request.Request, timeout: int = 30) -> Any:
    nonlocal calls_401
    calls_401 += 1
    raise urllib.error.HTTPError(
      req.full_url, 401, "Unauthorized", {"Retry-After": "1"}, io.BytesIO(b"bad token")  # type: ignore[arg-type]
    )

  monkeypatch.setattr(urllib.request, "urlopen", raise_401_retry)
  with pytest.raises(collect.AuthError):
    collect.http_get_json("/demo")
  assert calls_401 == 1
  assert sleeps == []


def test_github_get_paginated(monkeypatch: pytest.MonkeyPatch) -> None:
  calls: list[str] = []

  def fake_http_get(
    path: str, token: str | None = None, accept: str = "application/vnd.github+json", is_github: bool = True
  ) -> Any:
    calls.append(path)
    if path.startswith("/items?"):
      if path.endswith("&page=1"):
        return [{"id": i} for i in range(100)]
      return [{"id": 100}, {"id": 101}]
    if path.startswith("/user/repos?affiliation=owner&"):
      return []
    return {"not": "a list"}

  monkeypatch.setattr(collect, "http_get_json", fake_http_get)

  items = collect.github_get_paginated("/items", token="tok")
  assert len(items) == 102
  assert calls[0] == "/items?per_page=100&page=1"
  assert calls[1] == "/items?per_page=100&page=2"

  assert collect.github_get_paginated("/user/repos?affiliation=owner", token="tok") == []
  assert calls[2] == "/user/repos?affiliation=owner&per_page=100&page=1"

  assert collect.github_get_paginated("/non-list") == []


def test_discover_repos(monkeypatch: pytest.MonkeyPatch) -> None:
  called_paths: list[tuple[str, str | None]] = []

  def fake_paginated(
    path: str, token: str | None = None, accept: str = "application/vnd.github+json"
  ) -> list[dict[str, Any]]:
    called_paths.append((path, token))
    return [
      {"name": "demo", "full_name": "alice/demo", "fork": False, "archived": False},
      {"name": "forked", "full_name": "alice/forked", "fork": True, "archived": False},
    ]

  monkeypatch.setattr(collect, "github_get_paginated", fake_paginated)

  assert collect.discover_repos({"enabled": False}, "t") == []
  assert called_paths == []

  priv = collect.discover_repos({"enabled": True, "include_private": True}, "t")
  assert priv == ["alice/demo"]
  assert called_paths[-1] == ("/user/repos?affiliation=owner", "t")

  pub = collect.discover_repos({"enabled": True, "include_private": False, "username": "alice"}, "t")
  assert pub == ["alice/demo"]
  assert called_paths[-1] == ("/users/alice/repos?type=owner", "t")

  with pytest.raises(ValueError, match="auto_discover.username is required"):
    collect.discover_repos({"enabled": True, "include_private": False, "username": "  "}, "t")


def test_fetch_flasher_stats(monkeypatch: pytest.MonkeyPatch) -> None:
  captured_kwargs: dict[str, Any] = {}

  def fake_http_get(
    url: str, token: str | None = None, accept: str = "application/vnd.github+json", is_github: bool = True
  ) -> Any:
    captured_kwargs.update({"url": url, "token": token, "accept": accept, "is_github": is_github})
    if url.endswith("/bad"):
      return ["not", "dict"]
    return {
      "total_flashes": 3,
      "daily": {"2026-01-02": 2, "2026-01-01": 1},
      "by_repo": {},
    }

  monkeypatch.setattr(collect, "http_get_json", fake_http_get)

  res = collect.fetch_flasher_stats("https://worker.example/stats", token="ftok")
  assert captured_kwargs == {
    "url": "https://worker.example/stats",
    "token": "ftok",
    "accept": "application/json",
    "is_github": False,
  }
  assert list(res["daily"].keys()) == ["2026-01-01", "2026-01-02"]

  assert "profile_views" not in res

  def fake_http_get_with_pv(
    url: str, token: str | None = None, accept: str = "application/vnd.github+json", is_github: bool = True
  ) -> Any:
    return {
      "total_flashes": 1,
      "daily": {"2026-01-01": 1},
      "by_repo": {},
      "profile_views": {
        "total_views": 9,
        "daily": {"2026-01-02": 5, "2026-01-01": 4},
        "by_user": {"alice": {"total": 9, "daily": {"2026-01-02": 5, "2026-01-01": 4}}},
      },
    }

  monkeypatch.setattr(collect, "http_get_json", fake_http_get_with_pv)
  res_pv = collect.fetch_flasher_stats("https://worker.example/stats", token="ftok")
  assert list(res_pv["profile_views"]["daily"].keys()) == ["2026-01-01", "2026-01-02"]
  assert res_pv["profile_views"]["total_views"] == 9

  monkeypatch.setattr(collect, "http_get_json", fake_http_get)
  with pytest.raises(ValueError, match="non-object JSON"):
    collect.fetch_flasher_stats("https://worker.example/bad")


def test_collect_repo_full_and_backfill(monkeypatch: pytest.MonkeyPatch) -> None:
  def fake_http_get(
    path: str, token: str | None = None, accept: str = "application/vnd.github+json", is_github: bool = True
  ) -> Any:
    if path == "/repos/alice/demo":
      return {
        "full_name": "alice/demo",
        "description": "Demo repo",
        "language": "Python",
        "html_url": "https://github.com/alice/demo",
        "stargazers_count": 15,
        "forks_count": 3,
        "open_issues_count": 2,
      }
    if path == "/repos/alice/demo/traffic/views":
      return {
        "views": [
          {"timestamp": "", "count": 1, "uniques": 1},
          {"timestamp": "2026-01-09T00:00:00Z", "count": 20, "uniques": 11},
        ]
      }
    if path == "/repos/alice/demo/traffic/clones":
      return {
        "clones": [
          {"timestamp": "", "count": 1, "uniques": 1},
          {"timestamp": "2026-01-09T00:00:00Z", "count": 6, "uniques": 4},
        ]
      }
    if path == "/repos/alice/demo/traffic/popular/referrers":
      return [{"referrer": "github.com", "count": 10, "uniques": 7}]
    if path == "/repos/alice/demo/traffic/popular/paths":
      return [{"path": "/alice/demo", "title": "Demo", "count": 12, "uniques": 8}]
    raise AssertionError(f"Unexpected http_get_json path: {path}")

  def fake_paginated(
    path: str, token: str | None = None, accept: str = "application/vnd.github+json"
  ) -> list[Any]:
    if path == "/repos/alice/demo/releases":
      return [
        {
          "tag_name": "v1.1.0",
          "name": "Release 1.1.0",
          "published_at": "2026-01-08T12:00:00Z",
          "assets": [
            {"name": "app.tar.gz", "download_count": 10},
            {"name": "app.zip", "download_count": 5},
          ],
        },
        {
          "tag_name": "v1.0.0",
          "name": "",
          "created_at": "2026-01-02T09:00:00Z",
          "assets": [{"name": "old.zip", "download_count": 3}],
        },
      ]
    if path == "/repos/alice/demo/stargazers":
      assert accept == "application/vnd.github.star+json"
      return [
        {"starred_at": ""},
        {"starred_at": "2026-01-05T10:00:00Z"},
        {"starred_at": "2026-01-03T10:00:00Z"},
        {"starred_at": "2026-01-05T11:00:00Z"},
      ]
    raise AssertionError(f"Unexpected github_get_paginated path: {path}")

  monkeypatch.setattr(collect, "http_get_json", fake_http_get)
  monkeypatch.setattr(collect, "github_get_paginated", fake_paginated)

  result = collect.collect_repo(
    "alice/demo",
    token="tok",
    existing_repo={"history": {"2026-01-01": {"stars": 1}}},
    today="2026-01-10",
    backfill_stars=True,
  )

  assert result["total_downloads"] == 18
  assert len(result["releases"]) == 2
  assert result["releases"][1]["name"] == "v1.0.0"
  assert result["releases"][1]["published_at"] == "2026-01-02"
  assert result["referrers"] == [{"referrer": "github.com", "count": 10, "uniques": 7}]
  assert result["paths"] == [{"path": "/alice/demo", "title": "Demo", "count": 12, "uniques": 8}]
  assert list(result["history"].keys()) == [
    "2026-01-01",
    "2026-01-03",
    "2026-01-05",
    "2026-01-09",
    "2026-01-10",
  ]
  assert result["history"]["2026-01-03"]["stars"] == 1
  assert result["history"]["2026-01-05"]["stars"] == 3
  assert result["history"]["2026-01-09"] == {
    "views": 20,
    "unique_views": 11,
    "clones": 6,
    "unique_clones": 4,
  }
  assert result["history"]["2026-01-10"] == {
    "stars": 15,
    "forks": 3,
    "open_issues": 2,
    "downloads": 18,
  }


def test_collect_repo_traffic_and_backfill_errors(
  monkeypatch: pytest.MonkeyPatch, capsys: pytest.CaptureFixture[str]
) -> None:
  def fake_http_get(
    path: str, token: str | None = None, accept: str = "application/vnd.github+json", is_github: bool = True
  ) -> Any:
    if path == "/repos/alice/demo":
      return {"full_name": "alice/demo", "stargazers_count": 5, "forks_count": 1, "open_issues_count": 0}
    raise collect.ApiError(403, "Forbidden")

  def fake_paginated(
    path: str, token: str | None = None, accept: str = "application/vnd.github+json"
  ) -> list[Any]:
    if path == "/repos/alice/demo/releases":
      return []
    raise collect.ApiError(403, "Forbidden")

  monkeypatch.setattr(collect, "http_get_json", fake_http_get)
  monkeypatch.setattr(collect, "github_get_paginated", fake_paginated)

  existing_refs = [{"referrer": "old.example", "count": 5, "uniques": 3}]
  existing_paths = [{"path": "/old", "title": "Old", "count": 2, "uniques": 1}]

  result = collect.collect_repo(
    "alice/demo",
    token=None,
    existing_repo={"referrers": existing_refs, "paths": existing_paths},
    today=None,
    backfill_stars=True,
  )

  assert result["referrers"] == existing_refs
  assert result["paths"] == existing_paths
  assert collect.utc_today() in result["history"]

  err_out = capsys.readouterr().err
  for msg in (
    "traffic/views failed",
    "traffic/clones failed",
    "traffic/popular/referrers failed",
    "traffic/popular/paths failed",
    "star backfill failed",
  ):
    assert msg in err_out


def test_load_existing_stats(tmp_path: Path) -> None:
  missing = tmp_path / "missing.json"
  assert collect.load_existing_stats(missing, None) == {}

  plain = tmp_path / "plain.json"
  plain.write_text(json.dumps({"repos": {"alice/demo": {"stars": 1}}}), encoding="utf-8")
  assert collect.load_existing_stats(plain, None) == {"repos": {"alice/demo": {"stars": 1}}}

  enc_path = tmp_path / "enc.json"
  envelope = collect.encrypt_payload({"repos": {"alice/demo": {"stars": 2}}}, "pw")
  enc_path.write_text(json.dumps(envelope), encoding="utf-8")

  with pytest.raises(ValueError, match="DASHBOARD_PASSPHRASE is required"):
    collect.load_existing_stats(enc_path, None)

  assert collect.load_existing_stats(enc_path, "pw") == {"repos": {"alice/demo": {"stars": 2}}}


def test_collect_main_missing_config(
  tmp_path: Path, monkeypatch: pytest.MonkeyPatch, capsys: pytest.CaptureFixture[str]
) -> None:
  _clear_collect_env(monkeypatch)
  rc = collect.main(["--config", str(tmp_path / "missing.json"), "--output", str(tmp_path / "out.json")])
  assert rc == 1
  assert "config file not found" in capsys.readouterr().err


def test_collect_main_load_existing_error(
  tmp_path: Path, monkeypatch: pytest.MonkeyPatch, capsys: pytest.CaptureFixture[str]
) -> None:
  _clear_collect_env(monkeypatch)
  cfg = tmp_path / "config.json"
  cfg.write_text(json.dumps({"repos": []}), encoding="utf-8")
  out = tmp_path / "stats.json"
  out.write_text(json.dumps(collect.encrypt_payload({"repos": {}}, "pw")), encoding="utf-8")

  rc = collect.main(["--config", str(cfg), "--output", str(out)])
  assert rc == 1
  assert "Error loading existing stats" in capsys.readouterr().err


def test_collect_main_discover_auth_error(
  tmp_path: Path, monkeypatch: pytest.MonkeyPatch, capsys: pytest.CaptureFixture[str]
) -> None:
  _clear_collect_env(monkeypatch)
  cfg = tmp_path / "config.json"
  cfg.write_text(json.dumps({"repos": []}), encoding="utf-8")

  def raise_auth(*args: Any, **kwargs: Any) -> list[str]:
    raise collect.AuthError("bad creds")

  monkeypatch.setattr(collect, "discover_repos", raise_auth)
  rc = collect.main(["--config", str(cfg), "--output", str(tmp_path / "stats.json")])
  assert rc == 1
  assert "Authentication error during repo discovery" in capsys.readouterr().err


def test_collect_main_collect_auth_error(
  tmp_path: Path, monkeypatch: pytest.MonkeyPatch, capsys: pytest.CaptureFixture[str]
) -> None:
  _clear_collect_env(monkeypatch)
  cfg = tmp_path / "config.json"
  cfg.write_text(json.dumps({"repos": ["alice/demo"]}), encoding="utf-8")
  monkeypatch.setattr(collect, "discover_repos", lambda *a, **kw: [])

  def raise_auth(*args: Any, **kwargs: Any) -> dict[str, Any]:
    raise collect.AuthError("bad creds")

  monkeypatch.setattr(collect, "collect_repo", raise_auth)
  rc = collect.main(["--config", str(cfg), "--output", str(tmp_path / "stats.json")])
  assert rc == 1
  assert "Authentication error collecting alice/demo" in capsys.readouterr().err


def test_collect_main_all_repos_fail(
  tmp_path: Path, monkeypatch: pytest.MonkeyPatch, capsys: pytest.CaptureFixture[str]
) -> None:
  _clear_collect_env(monkeypatch)
  cfg = tmp_path / "config.json"
  cfg.write_text(json.dumps({"repos": ["alice/demo"]}), encoding="utf-8")
  monkeypatch.setattr(collect, "discover_repos", lambda *a, **kw: [])

  def raise_api(*args: Any, **kwargs: Any) -> dict[str, Any]:
    raise collect.ApiError(500, "server error")

  monkeypatch.setattr(collect, "collect_repo", raise_api)
  rc = collect.main(["--config", str(cfg), "--output", str(tmp_path / "stats.json")])
  assert rc == 1
  assert "all repositories failed" in capsys.readouterr().err


def test_collect_main_plaintext_partial_and_discovery_warning(
  tmp_path: Path, monkeypatch: pytest.MonkeyPatch, capsys: pytest.CaptureFixture[str]
) -> None:
  _clear_collect_env(monkeypatch)
  cfg = tmp_path / "config.json"
  cfg.write_text(json.dumps({"title": "My Stats", "repos": ["alice/bad", "alice/good"]}), encoding="utf-8")
  out = tmp_path / "stats.json"
  out.write_text(
    json.dumps({
      "repos": {"alice/existing": {"stars": 9}},
      "flasher": {"total_flashes": 2, "daily": {"2026-01-02": 2}, "by_repo": {}},
    }),
    encoding="utf-8",
  )

  def fail_discover(*args: Any, **kwargs: Any) -> list[str]:
    raise collect.ApiError(500, "boom")

  def fake_collect(slug: str, **kwargs: Any) -> dict[str, Any]:
    if slug == "alice/bad":
      raise collect.ApiError(500, "err")
    return {"full_name": slug, "stars": 10}

  monkeypatch.setattr(collect, "discover_repos", fail_discover)
  monkeypatch.setattr(collect, "collect_repo", fake_collect)

  rc = collect.main(["--config", str(cfg), "--output", str(out)])
  assert rc == 0

  io_capture = capsys.readouterr()
  assert "Warning: repo discovery failed" in io_capture.err
  assert "Warning: failed to collect alice/bad" in io_capture.err
  assert f"Wrote {out} (2 repos)" in io_capture.out

  written = json.loads(out.read_text(encoding="utf-8"))
  assert written["title"] == "My Stats"
  assert list(written["repos"].keys()) == ["alice/existing", "alice/good"]
  assert written["flasher"]["total_flashes"] == 2


def test_collect_main_flasher_fetch_success_and_failure(
  tmp_path: Path, monkeypatch: pytest.MonkeyPatch, capsys: pytest.CaptureFixture[str]
) -> None:
  _clear_collect_env(monkeypatch)
  cfg = tmp_path / "config.json"
  cfg.write_text(json.dumps({"repos": []}), encoding="utf-8")
  out = tmp_path / "stats.json"
  out.write_text(
    json.dumps({"repos": {}, "flasher": {"total_flashes": 1, "daily": {}, "by_repo": {}}}),
    encoding="utf-8",
  )
  monkeypatch.setattr(collect, "discover_repos", lambda *a, **kw: [])

  monkeypatch.setenv("FLASHER_STATS_URL", "https://worker.example/stats")
  monkeypatch.setenv("FLASHER_STATS_TOKEN", "ftok")

  seen: list[tuple[str, str | None]] = []

  def ok_flasher(url: str, token: str | None = None) -> dict[str, Any]:
    seen.append((url, token))
    return {
      "total_flashes": 42,
      "daily": {"2026-01-01": 42},
      "by_repo": {},
      "profile_views": {
        "total_views": 18,
        "daily": {"2026-01-01": 18},
        "by_user": {"alice": {"total": 18, "daily": {"2026-01-01": 18}}},
      },
    }

  monkeypatch.setattr(collect, "fetch_flasher_stats", ok_flasher)
  assert collect.main(["--config", str(cfg), "--output", str(out)]) == 0
  assert seen == [("https://worker.example/stats", "ftok")]
  written_ok = json.loads(out.read_text(encoding="utf-8"))
  assert written_ok["flasher"]["total_flashes"] == 42
  assert "profile_views" not in written_ok["flasher"]
  assert written_ok["profile_views"]["total_views"] == 18

  out.write_text(
    json.dumps({
      "repos": {},
      "flasher": {"total_flashes": 7, "daily": {}, "by_repo": {}},
      "profile_views": {"total_views": 11, "daily": {"2026-01-01": 11}, "by_user": {}},
    }),
    encoding="utf-8",
  )

  def fail_flasher(url: str, token: str | None = None) -> dict[str, Any]:
    raise collect.ApiError(502, "bad gw")

  monkeypatch.setattr(collect, "fetch_flasher_stats", fail_flasher)
  assert collect.main(["--config", str(cfg), "--output", str(out)]) == 0
  assert "Warning: failed to fetch flasher stats" in capsys.readouterr().err
  written_fail = json.loads(out.read_text(encoding="utf-8"))
  assert written_fail["flasher"]["total_flashes"] == 7
  assert written_fail["profile_views"]["total_views"] == 11


def test_collect_main_encrypted_and_backfill_flag(
  tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
  _clear_collect_env(monkeypatch)
  monkeypatch.setenv("DASHBOARD_PASSPHRASE", "secret-pass")
  monkeypatch.setenv("GH_TOKEN", "dummy-token")

  cfg = tmp_path / "config.json"
  cfg.write_text(json.dumps({"title": "Enc Stats", "repos": ["alice/one"]}), encoding="utf-8")
  out = tmp_path / "nested" / "stats.json"

  monkeypatch.setattr(collect, "discover_repos", lambda *a, **kw: ["alice/two"])

  recorded: dict[str, tuple[str | None, bool]] = {}

  def fake_collect(
    slug: str, token: str | None = None, existing_repo: Any = None, today: str | None = None, backfill_stars: bool = False
  ) -> dict[str, Any]:
    recorded[slug] = (token, backfill_stars)
    return {"full_name": slug, "stars": 3}

  monkeypatch.setattr(collect, "collect_repo", fake_collect)

  rc = collect.main(["--backfill-stars", "--config", str(cfg), "--output", str(out)])
  assert rc == 0
  assert recorded == {
    "alice/one": ("dummy-token", True),
    "alice/two": ("dummy-token", True),
  }

  envelope = json.loads(out.read_text(encoding="utf-8"))
  assert envelope["encrypted"] is True
  decrypted = collect.decrypt_payload(envelope, "secret-pass")
  assert decrypted["title"] == "Enc Stats"
  assert list(decrypted["repos"].keys()) == ["alice/one", "alice/two"]


def test_collect_repo_non_list_traffic_and_no_backfill(monkeypatch: pytest.MonkeyPatch) -> None:
  def fake_http_get(
    path: str, token: str | None = None, accept: str = "application/vnd.github+json", is_github: bool = True
  ) -> Any:
    if path == "/repos/alice/demo":
      return {
        "full_name": "alice/demo",
        "stargazers_count": 2,
        "forks_count": 1,
        "open_issues_count": 0,
      }
    return {}

  def fake_paginated(
    path: str, token: str | None = None, accept: str = "application/vnd.github+json"
  ) -> list[Any]:
    if path == "/repos/alice/demo/releases":
      return []
    raise AssertionError(f"Unexpected github_get_paginated path: {path}")

  monkeypatch.setattr(collect, "http_get_json", fake_http_get)
  monkeypatch.setattr(collect, "github_get_paginated", fake_paginated)

  existing_refs = [{"referrer": "example.com", "count": 1, "uniques": 1}]
  existing_paths = [{"path": "/a", "title": "A", "count": 1, "uniques": 1}]
  result = collect.collect_repo(
    "alice/demo",
    token="tok",
    existing_repo={"referrers": existing_refs, "paths": existing_paths},
    today="2026-01-10",
    backfill_stars=False,
  )

  assert result["referrers"] == existing_refs
  assert result["paths"] == existing_paths


def test_script_cli_entrypoints(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
  _clear_collect_env(monkeypatch)

  monkeypatch.setattr(sys, "argv", ["add_repo.py", "--config", str(tmp_path / "cfg.json"), "invalid"])
  with pytest.raises(SystemExit) as add_exc:
    runpy.run_path(str(SCRIPTS_DIR / "add_repo.py"), run_name="__main__")
  assert add_exc.value.code == 1

  monkeypatch.setattr(
    sys,
    "argv",
    ["collect.py", "--config", str(tmp_path / "missing.json"), "--output", str(tmp_path / "out.json")],
  )
  with pytest.raises(SystemExit) as collect_exc:
    runpy.run_path(str(SCRIPTS_DIR / "collect.py"), run_name="__main__")
  assert collect_exc.value.code == 1

  monkeypatch.setattr(sys, "path", [p for p in sys.path if p != str(SCRIPTS_DIR)])
  monkeypatch.setattr(
    sys,
    "argv",
    ["mock_data.py", "--days", "0", "--output", str(tmp_path / "mock.json")],
  )
  with pytest.raises(SystemExit) as mock_exc:
    runpy.run_path(str(SCRIPTS_DIR / "mock_data.py"), run_name="__main__")
  assert mock_exc.value.code == 1
  assert str(SCRIPTS_DIR) in sys.path


def test_collect_main_workers_validation(
  tmp_path: Path, monkeypatch: pytest.MonkeyPatch, capsys: pytest.CaptureFixture[str]
) -> None:
  _clear_collect_env(monkeypatch)
  cfg = tmp_path / "config.json"
  cfg.write_text(json.dumps({"repos": []}), encoding="utf-8")

  rc = collect.main(["--workers", "0", "--config", str(cfg), "--output", str(tmp_path / "stats.json")])
  assert rc == 1
  assert "--workers must be >= 1" in capsys.readouterr().err


def test_collect_main_concurrent_workers_deterministic_order(
  tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
  _clear_collect_env(monkeypatch)
  repos = ["alice/zeta", "alice/beta", "alice/alpha", "alice/gamma"]
  cfg = tmp_path / "config.json"
  cfg.write_text(json.dumps({"title": "Concurrent", "repos": repos}), encoding="utf-8")
  out_concurrent = tmp_path / "concurrent.json"
  out_serial = tmp_path / "serial.json"

  monkeypatch.setattr(collect, "discover_repos", lambda *a, **kw: [])
  barrier = threading.Barrier(2, timeout=5)
  alpha_done = threading.Event()
  completion_order: list[str] = []
  order_lock = threading.Lock()

  def fake_collect(slug: str, **kwargs: Any) -> dict[str, Any]:
    if slug in ("alice/alpha", "alice/zeta"):
      barrier.wait()
      if slug == "alice/alpha":
        alpha_done.wait(timeout=5)
    with order_lock:
      completion_order.append(slug)
    if slug == "alice/zeta":
      alpha_done.set()
    return {"full_name": slug, "stars": 1}

  monkeypatch.setattr(collect, "collect_repo", fake_collect)
  rc_concurrent = collect.main(
    ["--workers", "4", "--config", str(cfg), "--output", str(out_concurrent)]
  )
  assert rc_concurrent == 0
  assert completion_order.index("alice/zeta") < completion_order.index("alice/alpha")

  concurrent_data = json.loads(out_concurrent.read_text(encoding="utf-8"))
  expected_keys = ["alice/alpha", "alice/beta", "alice/gamma", "alice/zeta"]
  assert list(concurrent_data["repos"].keys()) == expected_keys

  monkeypatch.setattr(
    collect, "collect_repo", lambda slug, **kwargs: {"full_name": slug, "stars": 1}
  )
  rc_serial = collect.main(["--workers", "1", "--config", str(cfg), "--output", str(out_serial)])
  assert rc_serial == 0
  serial_data = json.loads(out_serial.read_text(encoding="utf-8"))
  assert list(serial_data["repos"].keys()) == expected_keys


def test_collect_main_concurrent_auth_error_fails_fast(
  tmp_path: Path, monkeypatch: pytest.MonkeyPatch, capsys: pytest.CaptureFixture[str]
) -> None:
  _clear_collect_env(monkeypatch)
  cfg = tmp_path / "config.json"
  cfg.write_text(
    json.dumps({"repos": ["alice/one", "alice/two", "alice/three", "alice/four"]}),
    encoding="utf-8",
  )
  monkeypatch.setattr(collect, "discover_repos", lambda *a, **kw: [])

  def fake_collect(slug: str, **kwargs: Any) -> dict[str, Any]:
    if slug == "alice/one":
      raise collect.AuthError("expired token")
    return {"full_name": slug, "stars": 1}

  monkeypatch.setattr(collect, "collect_repo", fake_collect)
  rc = collect.main(["--workers", "2", "--config", str(cfg), "--output", str(tmp_path / "stats.json")])
  assert rc == 1
  assert "Authentication error collecting" in capsys.readouterr().err


def test_collect_main_default_preserves_dropped_repos(
  tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
  _clear_collect_env(monkeypatch)
  cfg = tmp_path / "config.json"
  cfg.write_text(json.dumps({"repos": ["alice/kept"]}), encoding="utf-8")
  out = tmp_path / "stats.json"
  out.write_text(
    json.dumps({
      "repos": {
        "alice/dropped": {"stars": 5},
        "alice/kept": {"stars": 1},
      }
    }),
    encoding="utf-8",
  )

  monkeypatch.setattr(collect, "discover_repos", lambda *a, **kw: [])
  monkeypatch.setattr(collect, "collect_repo", lambda slug, **kw: {"full_name": slug, "stars": 2})

  rc = collect.main(["--config", str(cfg), "--output", str(out)])
  assert rc == 0

  written = json.loads(out.read_text(encoding="utf-8"))
  assert list(written["repos"].keys()) == ["alice/dropped", "alice/kept"]
  assert written["repos"]["alice/dropped"] == {"stars": 5}
  assert written["repos"]["alice/kept"] == {"full_name": "alice/kept", "stars": 2}


def test_collect_main_prune_removes_dropped_repos(
  tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
  _clear_collect_env(monkeypatch)
  cfg = tmp_path / "config.json"
  cfg.write_text(json.dumps({"repos": ["alice/kept-config", "alice/transient-fail"]}), encoding="utf-8")
  out = tmp_path / "stats.json"
  out.write_text(
    json.dumps({
      "repos": {
        "alice/dropped": {"stars": 5},
        "alice/kept-config": {"stars": 1},
        "alice/kept-discovered": {"stars": 2},
        "alice/transient-fail": {"stars": 7},
      },
      "flasher": {"total_flashes": 3, "daily": {"2026-01-01": 3}, "by_repo": {}},
    }),
    encoding="utf-8",
  )

  monkeypatch.setattr(collect, "discover_repos", lambda *a, **kw: ["alice/kept-discovered", "alice/new"])

  def fake_collect(slug: str, **kwargs: Any) -> dict[str, Any]:
    if slug == "alice/transient-fail":
      raise collect.ApiError(500, "err")
    return {"full_name": slug, "stars": 10}

  monkeypatch.setattr(collect, "collect_repo", fake_collect)

  rc = collect.main(["--prune", "--config", str(cfg), "--output", str(out)])
  assert rc == 0

  written = json.loads(out.read_text(encoding="utf-8"))
  assert "alice/dropped" not in written["repos"]
  assert list(written["repos"].keys()) == [
    "alice/kept-config",
    "alice/kept-discovered",
    "alice/new",
    "alice/transient-fail",
  ]
  assert written["repos"]["alice/transient-fail"] == {"stars": 7}
  assert written["repos"]["alice/kept-config"]["stars"] == 10
  assert written["repos"]["alice/kept-discovered"]["stars"] == 10
  assert written["repos"]["alice/new"]["stars"] == 10
  assert written["flasher"]["total_flashes"] == 3


def test_collect_main_prune_skipped_on_discovery_failure(
  tmp_path: Path, monkeypatch: pytest.MonkeyPatch, capsys: pytest.CaptureFixture[str]
) -> None:
  _clear_collect_env(monkeypatch)
  cfg = tmp_path / "config.json"
  cfg.write_text(json.dumps({"repos": ["alice/kept"]}), encoding="utf-8")
  out = tmp_path / "stats.json"
  out.write_text(
    json.dumps({
      "repos": {
        "alice/dropped": {"stars": 5},
        "alice/kept": {"stars": 1},
      }
    }),
    encoding="utf-8",
  )

  def fail_discover(*args: Any, **kwargs: Any) -> list[str]:
    raise collect.ApiError(500, "boom")

  monkeypatch.setattr(collect, "discover_repos", fail_discover)
  monkeypatch.setattr(collect, "collect_repo", lambda slug, **kw: {"full_name": slug, "stars": 10})

  rc = collect.main(["--prune", "--config", str(cfg), "--output", str(out)])
  assert rc == 0

  stderr = capsys.readouterr().err
  assert "Warning: repo discovery failed" in stderr
  assert "Warning: skipping --prune because repo discovery failed" in stderr

  written = json.loads(out.read_text(encoding="utf-8"))
  assert list(written["repos"].keys()) == ["alice/dropped", "alice/kept"]


def test_collect_main_prune_empty_target_repos_clears_when_discovery_succeeds(
  tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
  _clear_collect_env(monkeypatch)
  cfg = tmp_path / "config.json"
  cfg.write_text(json.dumps({"repos": []}), encoding="utf-8")
  out = tmp_path / "stats.json"
  out.write_text(json.dumps({"repos": {"alice/old": {"stars": 4}}}), encoding="utf-8")

  monkeypatch.setattr(collect, "discover_repos", lambda *a, **kw: [])

  rc = collect.main(["--prune", "--config", str(cfg), "--output", str(out)])
  assert rc == 0

  written = json.loads(out.read_text(encoding="utf-8"))
  assert written["repos"] == {}
