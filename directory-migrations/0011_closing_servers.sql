-- Servers that close when their last person leaves (src/accounts/closing.js), and "Your servers" in the order each
-- account last opened them (src/accounts/myservers.js).
--
-- A closed server is gone from the site straight away (its pages, join link, mod key and Discord bot stop
-- working), but its row stays, holding its address, for 7 days: whoever closed it can undo that from /servers.
-- After that the hourly cron deletes it, everything it recorded included, and its address is free again.
ALTER TABLE servers ADD COLUMN closed_at INTEGER;   -- unix seconds; NULL while it's open
ALTER TABLE servers ADD COLUMN closed_by TEXT;      -- the account (accounts.id) whose leaving closed it
CREATE INDEX servers_closed ON servers(closed_at) WHERE closed_at IS NOT NULL;

-- When the account last went into the server on the site (its page, its password, its join link). The list is
-- shown newest first; a server never opened since this was added counts from when it went on the list.
ALTER TABLE account_servers ADD COLUMN opened_at INTEGER;
