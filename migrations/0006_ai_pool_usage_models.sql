ALTER TABLE ai_provider_profiles ADD COLUMN daily_request_limit INTEGER;
ALTER TABLE ai_provider_profiles ADD COLUMN budget_note TEXT;
ALTER TABLE ai_provider_profiles ADD COLUMN expires_at TEXT;
ALTER TABLE ai_provider_profiles ADD COLUMN cooldown_until TEXT;
ALTER TABLE ai_provider_profiles ADD COLUMN available_models_json TEXT;
ALTER TABLE ai_provider_profiles ADD COLUMN models_fetched_at TEXT;
ALTER TABLE ai_provider_profiles ADD COLUMN remote_balance_json TEXT;
ALTER TABLE ai_provider_profiles ADD COLUMN total_requests INTEGER NOT NULL DEFAULT 0;
ALTER TABLE ai_provider_profiles ADD COLUMN total_prompt_tokens INTEGER NOT NULL DEFAULT 0;
ALTER TABLE ai_provider_profiles ADD COLUMN total_completion_tokens INTEGER NOT NULL DEFAULT 0;

CREATE TABLE IF NOT EXISTS ai_provider_usage_daily (
  provider_id TEXT NOT NULL,
  day TEXT NOT NULL,
  requests INTEGER NOT NULL DEFAULT 0,
  prompt_tokens INTEGER NOT NULL DEFAULT 0,
  completion_tokens INTEGER NOT NULL DEFAULT 0,
  errors INTEGER NOT NULL DEFAULT 0,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (provider_id, day)
);

CREATE INDEX IF NOT EXISTS idx_ai_provider_usage_day
  ON ai_provider_usage_daily(day, provider_id);
