CREATE TABLE IF NOT EXISTS flash_events (
  day TEXT NOT NULL,
  repo TEXT NOT NULL,
  version TEXT NOT NULL,
  count INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (day, repo, version)
);

CREATE INDEX IF NOT EXISTS idx_flash_events_repo ON flash_events (repo);

CREATE TABLE IF NOT EXISTS profile_views (
  day TEXT NOT NULL,
  username TEXT NOT NULL,
  count INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (day, username)
);

CREATE INDEX IF NOT EXISTS idx_profile_views_username ON profile_views (username);
