-- KARVETHIUM 玩家逻辑反馈池（免登录轻量级，零 PII，仅存哈希会话 ID）
CREATE TABLE IF NOT EXISTS karvethium_feedback (
  id TEXT PRIMARY KEY,
  session_hash TEXT NOT NULL,
  case_id TEXT NOT NULL,
  rating TEXT NOT NULL,
  stage TEXT NOT NULL DEFAULT 'solved',
  note TEXT,
  lang TEXT DEFAULT 'zh',
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_kv_feedback_created_at
  ON karvethium_feedback (created_at DESC);

CREATE INDEX IF NOT EXISTS idx_kv_feedback_case_id
  ON karvethium_feedback (case_id);
