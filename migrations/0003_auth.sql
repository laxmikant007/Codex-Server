-- Auth: Google-backed identity + rate-limit counters.

-- Stable Google subject id (email can change). Multiple NULLs stay distinct in SQLite.
ALTER TABLE users ADD COLUMN google_sub TEXT;
CREATE UNIQUE INDEX IF NOT EXISTS idx_users_google_sub ON users(google_sub);

-- Per-user daily message counter (UTC day). One row per (user, day).
CREATE TABLE IF NOT EXISTS usage_daily (
  user_id TEXT NOT NULL,
  day TEXT NOT NULL,
  count INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (user_id, day)
);

-- Fixed-window per-bucket counters (bucket = ip:<ip>:<route>) for pre-auth burst control.
CREATE TABLE IF NOT EXISTS rate_events (
  bucket TEXT NOT NULL,
  window_start INTEGER NOT NULL,
  count INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (bucket, window_start)
);
