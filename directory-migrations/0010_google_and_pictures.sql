-- Signing in with Google, and account pictures (src/accounts/google.js, src/accounts/picture.js).

-- Other ways into an account than its password: one row per (provider, that provider's id for the person). Only
-- 'google' so far. An account has at most one of each provider, and a Google account opens at most one mcstats
-- account. The email is the one the provider had when it was linked (shown on /account, "Signed in with Google
-- as …"); it can differ from the account's own email, which is still what roles go by (src/accounts/roles.js).
CREATE TABLE account_logins (
  provider    TEXT NOT NULL,             -- 'google'
  subject     TEXT NOT NULL,             -- Google's "sub": a stable id for the Google account, never reused
  account_id  TEXT NOT NULL REFERENCES accounts(id),
  email       TEXT,                      -- the provider's email for them, when linked (lowercased)
  picture     TEXT,                      -- the provider's profile picture address (https://…googleusercontent.com/…), or NULL
  created_at  INTEGER NOT NULL,          -- unix seconds
  used_at     INTEGER,                   -- last signed in with it
  PRIMARY KEY (provider, subject)
);
CREATE UNIQUE INDEX account_logins_account ON account_logins(account_id, provider);

-- The Minecraft player each account is on each server: connected in game (/mcstats connect) or given its email on
-- Admin → Players. Each server's own object has the real link (player_accounts, roster_email); this copy is so
-- the account's picture can be that player's head on every page, and only ever repeats what that server said
-- the last time the account opened its Chat log (or connected a player). Removed when that server says nobody.
CREATE TABLE account_players (
  account_id  TEXT NOT NULL REFERENCES accounts(id),
  server_id   TEXT NOT NULL REFERENCES servers(id),
  uuid        TEXT NOT NULL,             -- 32 hex characters (no dashes)
  name        TEXT NOT NULL,             -- the player's name there
  updated_at  INTEGER NOT NULL,
  PRIMARY KEY (account_id, server_id)
);

-- A picture the account uploaded on /account: a small square image (256×256 at most, 200 KB at most), made in the
-- browser from what was picked. Shown only to the account itself.
CREATE TABLE account_pictures (
  account_id  TEXT PRIMARY KEY REFERENCES accounts(id),
  type        TEXT NOT NULL,             -- 'image/png' | 'image/webp' | 'image/jpeg', from the file's own first bytes
  data        BLOB NOT NULL,
  updated_at  INTEGER NOT NULL
);

-- Which picture the account shows. NULL is automatic: its Minecraft head if it has a player, else its Google
-- picture, else the first letter of its email. Otherwise 'minecraft:<uuid>', 'google', 'upload' or 'letter';
-- one that isn't there any more (a player let go, Google unlinked) counts as automatic.
ALTER TABLE accounts ADD COLUMN picture TEXT;
