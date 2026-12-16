-- 003_team_join_requests.sql
CREATE TABLE IF NOT EXISTS team_join_requests (
  id TEXT PRIMARY KEY,
  team_id TEXT NOT NULL REFERENCES teams(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','approved','rejected','cancelled')),
  created_at INTEGER NOT NULL,
  reviewed_by TEXT REFERENCES users(id) ON DELETE SET NULL,
  reviewed_at INTEGER
);
CREATE INDEX IF NOT EXISTS idx_team_join_requests_team ON team_join_requests (team_id, status);
CREATE INDEX IF NOT EXISTS idx_team_join_requests_user ON team_join_requests (user_id, status);
CREATE UNIQUE INDEX IF NOT EXISTS idx_team_join_requests_pending_unique ON team_join_requests (team_id, user_id) WHERE status='pending';

ALTER TABLE encrypted_videos ADD COLUMN reshare_required INTEGER NOT NULL DEFAULT 0;
