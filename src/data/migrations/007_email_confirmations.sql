-- One-time links that confirm a registered email address (AC-45). Only the SHA-256 hash of the
-- token in the link is stored, like session tokens, so a database leak gives no usable link.
-- A link expires after 24 hours; it is deleted when used, and a new one replaces the old ones.
CREATE TABLE email_confirmations (
  token_hash  TEXT PRIMARY KEY,
  user_id     INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires_at  TIMESTAMPTZ NOT NULL,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX email_confirmations_by_user ON email_confirmations (user_id);
