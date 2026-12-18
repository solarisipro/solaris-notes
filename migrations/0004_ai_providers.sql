-- AI provider profiles with AES-256-GCM encrypted API keys & failover state

CREATE TABLE IF NOT EXISTS ai_provider_profiles (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  provider_type TEXT NOT NULL,
  base_url TEXT NOT NULL,
  api_key_enc TEXT NOT NULL,
  key_hint TEXT NOT NULL,
  default_model TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT 'standby',
  enabled INTEGER NOT NULL DEFAULT 1,
  last_status TEXT NOT NULL DEFAULT 'unknown',
  last_error TEXT,
  last_latency_ms INTEGER,
  last_checked_at TEXT,
  last_alerted_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_ai_provider_role_enabled
  ON ai_provider_profiles(role, enabled, updated_at DESC);
