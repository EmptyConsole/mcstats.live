-- When an account last closed "Need something custom?" under a chat log (GET and POST /api/account/reach,
-- src/accounts/account.js): JSON, { n: times closed, due: when it's back, in ms }, or NULL when it never has.
ALTER TABLE accounts ADD COLUMN reach_closed TEXT;
