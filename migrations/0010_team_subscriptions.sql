-- Migration 0010: Gemini Team / AI subscription & anti-chargeback management

CREATE TABLE IF NOT EXISTS team_master_accounts (
  id TEXT PRIMARY KEY,
  domain TEXT NOT NULL,
  admin_email_enc TEXT NOT NULL,
  plan_type TEXT NOT NULL DEFAULT 'team_standard_trial',
  status TEXT NOT NULL DEFAULT 'active',
  started_at TEXT,
  expires_at TEXT NOT NULL,
  remind_days_json TEXT NOT NULL DEFAULT '[7,3,1]',
  card_label_enc TEXT,
  gemini_admin_url_enc TEXT,
  billing_cancel_url_enc TEXT,
  notes_enc TEXT,
  cancelled_at TEXT,
  created_by TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_team_master_status_expires
  ON team_master_accounts(status, expires_at ASC);

CREATE TABLE IF NOT EXISTS team_member_accounts (
  id TEXT PRIMARY KEY,
  master_account_id TEXT NOT NULL,
  member_email_enc TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT 'member',
  seat_status TEXT NOT NULL DEFAULT 'assigned',
  assigned_at TEXT,
  notes_enc TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_team_member_master
  ON team_member_accounts(master_account_id, updated_at DESC);

CREATE TABLE IF NOT EXISTS subscription_events (
  id TEXT PRIMARY KEY,
  master_account_id TEXT NOT NULL,
  event_type TEXT NOT NULL,
  remind_day INTEGER,
  remind_for_expires_at TEXT,
  detail_enc TEXT,
  actor_email TEXT,
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_sub_events_master_created
  ON subscription_events(master_account_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_sub_events_remind_dedup
  ON subscription_events(master_account_id, event_type, remind_for_expires_at, remind_day);
