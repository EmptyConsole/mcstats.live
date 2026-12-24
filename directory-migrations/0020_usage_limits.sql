-- Usage limits (src/usage/limits.js) and the site's internal pages (/internal, src/site/internal.js).

-- A server's tier, and any limits of its own. No row: Basic, with Basic's limits.
--   tier      'basic' or 'partner'
--   limits    JSON, { metric: number }: only those that differ from its tier's
--   featured  1: it's under "Our partners" on the landing page (src/site/partners.js); position: in which order
CREATE TABLE IF NOT EXISTS server_limits (
  server_id TEXT PRIMARY KEY,
  tier      TEXT NOT NULL DEFAULT 'basic',
  limits    TEXT NOT NULL DEFAULT '{}',
  featured  INTEGER NOT NULL DEFAULT 0,
  position  INTEGER NOT NULL DEFAULT 0,
  set_by    TEXT,
  set_at    INTEGER
);

-- What each server has used, as it last said itself (src/usage/meter.js): one row a week, the week named by its Monday.
--   data      JSON, { metric: number }: nothing else about the server
CREATE TABLE IF NOT EXISTS server_usage (
  server_id  TEXT NOT NULL,
  week       TEXT NOT NULL,
  data       TEXT NOT NULL,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (server_id, week)
);
CREATE INDEX IF NOT EXISTS server_usage_week ON server_usage (week);

-- Accounts that may see internal pages, beside the super admins (SUPER_ADMIN_EMAIL), who see and change all of them.
--   pages  comma-separated: analytics, github, servers
--   edit   1: may change servers' tiers and limits, not just look
CREATE TABLE IF NOT EXISTS internal_access (
  email    TEXT PRIMARY KEY,
  pages    TEXT NOT NULL,
  edit     INTEGER NOT NULL DEFAULT 0,
  added_by TEXT,
  added_at INTEGER NOT NULL
);

-- Whoever could see /site-analytics had the site's numbers and the GitHub ones.
INSERT OR IGNORE INTO internal_access (email, pages, edit, added_by, added_at)
  SELECT email, 'analytics,github', 0, added_by, added_at FROM site_viewers;

-- The two partners there are, by their servers' own ids: until now a list in the code.
INSERT OR IGNORE INTO server_limits (server_id, tier, featured, position, set_by, set_at) VALUES
  ('83bcd760c3c433c9', 'partner', 1, 1, 'migration', unixepoch()),
  ('781d18e6a1dc8825', 'partner', 1, 2, 'migration', unixepoch());
