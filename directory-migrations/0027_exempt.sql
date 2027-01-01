-- Servers whose page is never deleted for being unused, ticked on /internal/servers (src/accounts/expiry.js): 1 exempt, 0 not,
-- NULL never said, which is exempt only for the server from before servers had their own. The server's own object goes by its copy
-- (EXPIRY_KEEP).
ALTER TABLE server_limits ADD COLUMN exempt INTEGER;
