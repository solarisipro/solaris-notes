-- Scheme A: Gateway estimated spend budget cap & expiry circuit breaker
ALTER TABLE ai_provider_profiles ADD COLUMN budget_limit_usd REAL;
ALTER TABLE ai_provider_profiles ADD COLUMN input_price_per_m REAL;
ALTER TABLE ai_provider_profiles ADD COLUMN output_price_per_m REAL;
ALTER TABLE ai_provider_profiles ADD COLUMN estimated_spend_usd REAL NOT NULL DEFAULT 0;
ALTER TABLE ai_provider_profiles ADD COLUMN budget_stop_reason TEXT;
ALTER TABLE ai_provider_profiles ADD COLUMN gcp_project_id TEXT;
ALTER TABLE ai_provider_profiles ADD COLUMN gcp_auto_disable_billing INTEGER NOT NULL DEFAULT 0;

-- Scheme B: GCP Cloud Billing Budget Pub/Sub Push webhook audit & idempotency table
CREATE TABLE IF NOT EXISTS gcp_budget_events (
  id TEXT PRIMARY KEY,
  message_id TEXT NOT NULL UNIQUE,
  budget_display_name TEXT,
  gcp_project_id TEXT,
  cost_amount REAL,
  budget_amount REAL,
  currency_code TEXT,
  alert_threshold_exceeded REAL,
  action_taken TEXT NOT NULL,
  detail TEXT,
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_gcp_budget_events_created
  ON gcp_budget_events(created_at DESC);
