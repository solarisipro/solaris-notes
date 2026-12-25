ALTER TABLE user_vertex_bridges ADD COLUMN shared_to_pool INTEGER NOT NULL DEFAULT 0;
ALTER TABLE user_vertex_bridges ADD COLUMN pool_cooldown_until TEXT;
ALTER TABLE ai_client_keys ADD COLUMN allowed_models_json TEXT;

CREATE INDEX IF NOT EXISTS idx_user_vertex_bridges_shared_pool
  ON user_vertex_bridges(shared_to_pool, enabled, updated_at DESC);
