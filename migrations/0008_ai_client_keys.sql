CREATE TABLE IF NOT EXISTS ai_client_keys (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  owner_email TEXT,
  note TEXT,
  token_hash TEXT NOT NULL UNIQUE,
  token_hint TEXT NOT NULL,
  daily_limit INTEGER NOT NULL DEFAULT 200,
  allow_model_override INTEGER NOT NULL DEFAULT 0,
  enabled INTEGER NOT NULL DEFAULT 1,
  disabled_reason TEXT,
  expires_at TEXT,
  last_status TEXT NOT NULL DEFAULT 'unknown',
  last_error TEXT,
  last_used_at TEXT,
  total_requests INTEGER NOT NULL DEFAULT 0,
  total_prompt_tokens INTEGER NOT NULL DEFAULT 0,
  total_completion_tokens INTEGER NOT NULL DEFAULT 0,
  created_by TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_ai_client_keys_hash
  ON ai_client_keys(token_hash);

CREATE INDEX IF NOT EXISTS idx_ai_client_keys_enabled
  ON ai_client_keys(enabled, updated_at DESC);

CREATE TABLE IF NOT EXISTS ai_client_key_usage_daily (
  key_id TEXT NOT NULL,
  day TEXT NOT NULL,
  requests INTEGER NOT NULL DEFAULT 0,
  prompt_tokens INTEGER NOT NULL DEFAULT 0,
  completion_tokens INTEGER NOT NULL DEFAULT 0,
  errors INTEGER NOT NULL DEFAULT 0,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (key_id, day)
);
