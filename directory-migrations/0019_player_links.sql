-- The players accounts linked themselves to in game (/mcstats connect), one per account and server: a copy of each server's
-- own player_accounts, for servers that let people linked on another server chat too (src/accounts/chatlink.js). Unlike
-- account_players, never a player an admin gave an account: only links the player proved by being on that server.
CREATE TABLE player_links (
  account_id  TEXT NOT NULL REFERENCES accounts(id),
  server_id   TEXT NOT NULL REFERENCES servers(id),
  uuid        TEXT NOT NULL,             -- with dashes, lowercase
  name        TEXT NOT NULL,             -- the player's name there
  cracked     INTEGER NOT NULL,          -- 1 when nobody checked the name: the server lets players on without a paid account
  linked_at   INTEGER NOT NULL,          -- unix seconds
  PRIMARY KEY (account_id, server_id)
);
