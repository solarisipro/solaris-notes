-- Migration 0009: Fine-grained RBAC admin members & encrypted ops links board

CREATE TABLE IF NOT EXISTS admin_ops_links (
  id TEXT PRIMARY KEY,
  title_enc TEXT NOT NULL,
  group_name TEXT NOT NULL DEFAULT '控制台',
  url_enc TEXT NOT NULL,
  note_enc TEXT,
  expires_at TEXT,
  sso_enabled INTEGER NOT NULL DEFAULT 0,
  sso_secret_enc TEXT,
  sort_order INTEGER NOT NULL DEFAULT 100,
  created_by TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_admin_ops_links_sort
  ON admin_ops_links(sort_order ASC, updated_at DESC);

CREATE TABLE IF NOT EXISTS admin_members (
  email TEXT PRIMARY KEY,
  display_name TEXT,
  note TEXT,
  permissions_json TEXT NOT NULL DEFAULT '[]',
  allowed_ops_link_ids_json TEXT NOT NULL DEFAULT '[]',
  enabled INTEGER NOT NULL DEFAULT 1,
  created_by TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_admin_members_enabled
  ON admin_members(enabled, updated_at DESC);
