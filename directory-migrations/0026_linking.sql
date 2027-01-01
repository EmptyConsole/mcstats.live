-- Linking a Minecraft server to its page with /mcstats setup <code>, and deleting pages nobody uses
-- (src/accounts/linking.js, src/accounts/expiry.js).

-- When the server's mod first sent anything; NULL until it has. The server's own object says so (src/core/tenant.js
-- syncLinked); the ones linked already are filled in from the last census, and each says it again when it next starts.
ALTER TABLE servers ADD COLUMN linked_at INTEGER;
UPDATE servers SET linked_at = (SELECT json_extract(c.data, '$.first_upload_at') FROM server_census c WHERE c.server_id = servers.id);

-- A server's setup code. The code itself isn't here: it's worked out from SESSION_SECRET, the server and n, so its owner can be
-- shown it again at any time, and this only holds a keyed hash to find it by. A new one is the next n.
CREATE TABLE setup_codes (
  server_id   TEXT PRIMARY KEY,
  n           INTEGER NOT NULL DEFAULT 1,
  code_hash   TEXT NOT NULL UNIQUE,
  made_at     INTEGER NOT NULL,
  used_at     INTEGER                    -- when it last linked a Minecraft server; NULL for never
);

-- From when reminders and deletions apply by themselves. Servers that were already due one then are left alone until
-- 'expiry_old' says otherwise (a list of 'unlinked' and 'inactive': docs/HOW-IT-WORKS.md, Pages nobody uses).
INSERT OR IGNORE INTO site_settings (key, value, set_by, set_at)
  VALUES ('expiry_from', CAST(CAST(strftime('%s', 'now') AS INTEGER) AS TEXT), 'migration', CAST(strftime('%s', 'now') AS INTEGER));

-- Emails the site's operators sent to a server's owners from /internal/servers/messages (src/site/messages.js). Who they went to
-- isn't here, only to how many.
CREATE TABLE server_messages (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  server_id   TEXT NOT NULL,
  subject     TEXT NOT NULL,
  body        TEXT NOT NULL,
  sent_by     TEXT NOT NULL,
  sent_at     INTEGER NOT NULL,
  sent        INTEGER NOT NULL           -- how many owners it was emailed to
);
CREATE INDEX server_messages_by_server ON server_messages (server_id, sent_at);
