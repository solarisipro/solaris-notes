-- KARVETHIUM 禁忌档案早鸟预约邮箱池（零成本商业化需求验证）
CREATE TABLE IF NOT EXISTS karvethium_waitlist (
  id TEXT PRIMARY KEY,
  email_hash TEXT UNIQUE NOT NULL,
  email TEXT NOT NULL,
  lang TEXT DEFAULT 'zh',
  source TEXT DEFAULT 'membership',
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_kv_waitlist_created_at
  ON karvethium_waitlist (created_at DESC);
