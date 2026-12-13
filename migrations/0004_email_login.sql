-- Email one-time-code sign-in.
-- One pending code per email (a new request replaces the old one). Only a hash of the
-- code is stored; attempts caps guessing; sent_count/window caps how often codes are sent.
CREATE TABLE IF NOT EXISTS email_codes (
  email TEXT PRIMARY KEY,           -- lowercased
  code_hash TEXT NOT NULL,          -- SHA-256 hex of "<email>:<code>:<SESSION_SECRET>"
  expires_at INTEGER NOT NULL,      -- epoch seconds
  attempts INTEGER NOT NULL DEFAULT 0,
  sent_count INTEGER NOT NULL DEFAULT 1,
  window_start INTEGER NOT NULL     -- epoch seconds; sent_count resets after an hour
);

-- Case-insensitive email lookups (users.email is already UNIQUE as stored).
CREATE INDEX IF NOT EXISTS idx_users_email_lower ON users(lower(email));
