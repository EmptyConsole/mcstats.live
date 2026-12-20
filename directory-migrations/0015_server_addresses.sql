-- The landing page's server status lookup (src/site/status.js) says when the server looked up has a public page on
-- mcstats. For that the directory keeps a copy of each server's game address (its MC_SERVER setting, lowercased,
-- without the default port), beside the copy of whether it's public (0014_public_servers.sql). The server's object
-- writes it when it changes, and once when it first starts after this was added (src/core/tenant.js syncDirectory), so
-- nothing is filled in here.
ALTER TABLE servers ADD COLUMN address TEXT;                    -- NULL when it has none
CREATE INDEX servers_address ON servers(address) WHERE address IS NOT NULL;
