-- Allow anonymous user preferences by relaxing the user_id FK
-- The user_id IS NULL case represents anonymous/unauthenticated users

-- Recreate user_preferences without FK constraint on user_id
-- (SQLite doesn't support DROP CONSTRAINT, so we recreate)
CREATE TABLE IF NOT EXISTS user_preferences_new (
  id TEXT PRIMARY KEY,
  user_id TEXT UNIQUE,
  theme TEXT NOT NULL DEFAULT 'system',
  default_model TEXT NOT NULL DEFAULT 'grok-3-mini',
  temperature REAL NOT NULL DEFAULT 0.7,
  stream_responses INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

INSERT INTO user_preferences_new SELECT * FROM user_preferences;
DROP TABLE user_preferences;
ALTER TABLE user_preferences_new RENAME TO user_preferences;

-- Also seed conversations to not require user_id FK
-- (already nullable, but ensure constraint allows NULL)
