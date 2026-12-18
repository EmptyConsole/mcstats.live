-- The landing page's server status lookup (src/status.js) says when the server looked up has a public page on
-- mcstats. For that the directory keeps a copy of two of each server's own settings: its game address (MC_SERVER,
-- lowercased, without the default port) and whether it's public (PUBLIC). The server's object writes them when they
-- change, and once when it first starts after this was added (src/tenant.js syncDirectory), so nothing is filled in here.
ALTER TABLE servers ADD COLUMN address TEXT;                    -- NULL when it has none
ALTER TABLE servers ADD COLUMN public INTEGER NOT NULL DEFAULT 0;
CREATE INDEX servers_address ON servers(address) WHERE address IS NOT NULL;
