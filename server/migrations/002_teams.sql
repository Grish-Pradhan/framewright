-- 002_teams.sql
-- Team collaboration (additive).

CREATE TABLE IF NOT EXISTS teams (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  logo_path TEXT,
  owner_id TEXT NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_teams_owner ON teams (owner_id);

CREATE TABLE IF NOT EXISTS team_members (
  id TEXT PRIMARY KEY,
  team_id TEXT NOT NULL REFERENCES teams(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  role TEXT NOT NULL CHECK (role IN ('owner','admin','editor','viewer')),
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','removed')),
  joined_at INTEGER NOT NULL,
  UNIQUE (team_id, user_id)
);
CREATE INDEX IF NOT EXISTS idx_team_members_user ON team_members (user_id, status);
CREATE INDEX IF NOT EXISTS idx_team_members_team ON team_members (team_id, status);

CREATE TABLE IF NOT EXISTS team_invitations (
  id TEXT PRIMARY KEY,
  team_id TEXT NOT NULL REFERENCES teams(id) ON DELETE CASCADE,
  invited_user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  invited_by TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','accepted','rejected','cancelled','expired')),
  token_hash TEXT,
  expires_at INTEGER NOT NULL,
  created_at INTEGER NOT NULL,
  responded_at INTEGER
);
CREATE INDEX IF NOT EXISTS idx_team_invites_user ON team_invitations (invited_user_id, status);
CREATE INDEX IF NOT EXISTS idx_team_invites_team ON team_invitations (team_id, status);

-- Shared resource mapping. resource_type maps to existing tables.
CREATE TABLE IF NOT EXISTS team_files (
  id TEXT PRIMARY KEY,
  team_id TEXT NOT NULL REFERENCES teams(id) ON DELETE CASCADE,
  resource_type TEXT NOT NULL CHECK (resource_type IN ('signed_video','encrypted_video','project')),
  resource_id TEXT NOT NULL,
  shared_by TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  visibility TEXT NOT NULL DEFAULT 'team' CHECK (visibility IN ('private','team','selected','public_verification')),
  created_at INTEGER NOT NULL,
  UNIQUE (team_id, resource_type, resource_id)
);
CREATE INDEX IF NOT EXISTS idx_team_files_team ON team_files (team_id, resource_type);

CREATE TABLE IF NOT EXISTS file_permissions (
  id TEXT PRIMARY KEY,
  resource_type TEXT NOT NULL CHECK (resource_type IN ('signed_video','encrypted_video','project')),
  resource_id TEXT NOT NULL,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  team_id TEXT REFERENCES teams(id) ON DELETE CASCADE,
  permission_type TEXT NOT NULL CHECK (permission_type IN ('view','download','verify','edit')),
  granted_by TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at INTEGER NOT NULL,
  UNIQUE (resource_type, resource_id, user_id, permission_type)
);
CREATE INDEX IF NOT EXISTS idx_file_permissions_user ON file_permissions (user_id, resource_type);
CREATE INDEX IF NOT EXISTS idx_file_permissions_resource ON file_permissions (resource_type, resource_id);

CREATE TABLE IF NOT EXISTS team_audit_logs (
  id TEXT PRIMARY KEY,
  team_id TEXT REFERENCES teams(id) ON DELETE CASCADE,
  actor_id TEXT REFERENCES users(id) ON DELETE SET NULL,
  action TEXT NOT NULL,
  resource_id TEXT,
  metadata_json TEXT,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_team_audit_team ON team_audit_logs (team_id, created_at DESC);

-- Share links (expiring download/verify links for resources).
CREATE TABLE IF NOT EXISTS share_links (
  id TEXT PRIMARY KEY,
  resource_type TEXT NOT NULL CHECK (resource_type IN ('signed_video','encrypted_video')),
  resource_id TEXT NOT NULL,
  created_by TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token_hash TEXT NOT NULL UNIQUE,
  permission TEXT NOT NULL CHECK (permission IN ('view','download','verify')),
  expires_at INTEGER NOT NULL,
  revoked_at INTEGER,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_share_links_resource ON share_links (resource_type, resource_id);
