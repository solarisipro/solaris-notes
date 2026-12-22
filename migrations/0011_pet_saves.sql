CREATE TABLE IF NOT EXISTS pet_saves (
  user_id TEXT PRIMARY KEY,
  save_version INTEGER NOT NULL DEFAULT 1,
  revision INTEGER NOT NULL DEFAULT 1,
  save_json TEXT NOT NULL,
  active_species TEXT,
  active_stage INTEGER NOT NULL DEFAULT 1,
  highest_floor INTEGER NOT NULL DEFAULT 0,
  pet_count INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_pet_saves_floor
  ON pet_saves (highest_floor DESC, updated_at DESC);
