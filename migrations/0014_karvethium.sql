-- KARVETHIUM (烬誓界) schema extension on shared solaris-notes-db (D1 / SQLite)
-- Keeps all mystery-game progress separate from pet_saves.save_json so the
-- existing solaris-notes pet whitelist sanitizer never drops fields.

CREATE TABLE IF NOT EXISTS karvethium_profiles (
  user_id TEXT PRIMARY KEY,
  preferred_lang TEXT NOT NULL DEFAULT 'zh',
  pet_skin_mode TEXT NOT NULL DEFAULT 'relic',
  free_hints_date TEXT NOT NULL DEFAULT '',
  free_hints_used INTEGER NOT NULL DEFAULT 0,
  membership_tier TEXT NOT NULL DEFAULT 'free',
  membership_expires_at TEXT,
  total_solved INTEGER NOT NULL DEFAULT 0,
  total_score INTEGER NOT NULL DEFAULT 0,
  daily_streak INTEGER NOT NULL DEFAULT 0,
  last_daily_date TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS karvethium_case_progress (
  user_id TEXT NOT NULL,
  case_id TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'in_progress',
  discovered_hotspots_json TEXT NOT NULL DEFAULT '[]',
  collected_evidence_json TEXT NOT NULL DEFAULT '[]',
  cracked_contradictions_json TEXT NOT NULL DEFAULT '[]',
  timeline_state_json TEXT NOT NULL DEFAULT '[]',
  cipher_state_json TEXT NOT NULL DEFAULT '{}',
  hints_used_json TEXT NOT NULL DEFAULT '[]',
  best_rank TEXT,
  best_score INTEGER NOT NULL DEFAULT 0,
  attempts INTEGER NOT NULL DEFAULT 0,
  solved_at TEXT,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (user_id, case_id)
);

CREATE INDEX IF NOT EXISTS idx_karvethium_progress_user
  ON karvethium_case_progress (user_id, updated_at DESC);

CREATE TABLE IF NOT EXISTS karvethium_submissions (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  case_id TEXT NOT NULL,
  verdict_json TEXT NOT NULL,
  is_correct INTEGER NOT NULL DEFAULT 0,
  rank TEXT NOT NULL,
  score INTEGER NOT NULL DEFAULT 0,
  hints_count INTEGER NOT NULL DEFAULT 0,
  reward_json TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_karvethium_submissions_user_case
  ON karvethium_submissions (user_id, case_id, created_at DESC);
