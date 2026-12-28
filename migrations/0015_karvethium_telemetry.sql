-- 0015_karvethium_telemetry.sql
-- KARVETHIUM（烬誓界）匿名行为漏斗埋点表（仅存哈希会话 ID 与案件步骤事件，零 PII）

CREATE TABLE IF NOT EXISTS karvethium_events (
  id TEXT PRIMARY KEY,
  session_hash TEXT NOT NULL,
  user_id TEXT,
  event_name TEXT NOT NULL,
  case_id TEXT,
  lang TEXT,
  meta_json TEXT,
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_kv_events_time_name
  ON karvethium_events (created_at DESC, event_name);

CREATE INDEX IF NOT EXISTS idx_kv_events_case_name
  ON karvethium_events (case_id, event_name);
