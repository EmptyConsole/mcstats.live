-- The keys an account has changed in Liveview's Keys panel (GET and POST /api/account/keys, src/accounts/account.js): JSON,
-- { action: [key, …] } for the actions that differ from the usual ones, or NULL when none do.
ALTER TABLE accounts ADD COLUMN liveview_keys TEXT;
