-- Temporary links to the internal pages (/internal/link/<token>), made on /internal/roles by super admins (src/site/insiders.js). A link
-- works while its row is here and its time isn't up: revoking one deletes the row, and those that ran out go when the next is made.
--   id        SHA-256 of the link's token, which itself is only in the link
--   email     the super admin who made it
--   until_at  when it stops working
CREATE TABLE IF NOT EXISTS internal_links (
  id       TEXT PRIMARY KEY,
  email    TEXT NOT NULL,
  made_at  INTEGER NOT NULL,
  until_at INTEGER NOT NULL
);
