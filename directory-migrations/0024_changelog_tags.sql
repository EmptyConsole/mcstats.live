-- The tags someone picked for a commit on /internal/changelog, in place of the ones it has by itself (src/site/changelogtags.js).
--   sha     the commit's full id
--   tags    their ids, the main one first, with commas between; empty when it was left with none
--   set_by  the account that picked them
CREATE TABLE IF NOT EXISTS changelog_tags (
  sha     TEXT PRIMARY KEY,
  tags    TEXT NOT NULL,
  set_by  TEXT NOT NULL,
  set_at  INTEGER NOT NULL
);
