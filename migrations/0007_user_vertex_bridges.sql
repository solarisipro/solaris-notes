CREATE TABLE IF NOT EXISTS user_vertex_bridges (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  name TEXT NOT NULL,
  project_id TEXT NOT NULL,
  location TEXT NOT NULL DEFAULT 'us-central1',
  base_url TEXT NOT NULL,
  default_model TEXT NOT NULL DEFAULT 'gemini-2.5-flash',
  sa_json_enc TEXT NOT NULL,
  token_hash TEXT NOT NULL,
  token_hint TEXT NOT NULL,
  daily_limit INTEGER NOT NULL DEFAULT 300,
  enabled INTEGER NOT NULL DEFAULT 1,
  disabled_reason TEXT,
  last_status TEXT NOT NULL DEFAULT 'unknown',
  last_error TEXT,
  last_used_at TEXT,
  total_requests INTEGER NOT NULL DEFAULT 0,
  total_prompt_tokens INTEGER NOT NULL DEFAULT 0,
  total_completion_tokens INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_user_vertex_bridges_user
  ON user_vertex_bridges(user_id, created_at DESC);

CREATE UNIQUE INDEX IF NOT EXISTS idx_user_vertex_bridges_token_hash
  ON user_vertex_bridges(token_hash);

CREATE TABLE IF NOT EXISTS user_vertex_bridge_usage_daily (
  bridge_id TEXT NOT NULL,
  day TEXT NOT NULL,
  requests INTEGER NOT NULL DEFAULT 0,
  prompt_tokens INTEGER NOT NULL DEFAULT 0,
  completion_tokens INTEGER NOT NULL DEFAULT 0,
  errors INTEGER NOT NULL DEFAULT 0,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (bridge_id, day)
);

CREATE INDEX IF NOT EXISTS idx_uvb_usage_day
  ON user_vertex_bridge_usage_daily(day, bridge_id);
