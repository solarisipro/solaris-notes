-- Real note view counts with 6-hour per-visitor deduplication

CREATE TABLE IF NOT EXISTS note_views (
  note_slug TEXT PRIMARY KEY,
  views INTEGER NOT NULL DEFAULT 0,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS note_view_events (
  note_slug TEXT NOT NULL,
  visitor_hash TEXT NOT NULL,
  last_viewed_at INTEGER NOT NULL,
  PRIMARY KEY (note_slug, visitor_hash)
);

CREATE INDEX IF NOT EXISTS idx_note_view_events_last
  ON note_view_events (last_viewed_at);
