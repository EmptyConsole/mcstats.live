-- Whether servers' pages start out in wide mode for this account (the top bar's button, public/js/dashboard/wide.js): 1 when
-- it was switched on at /account, 0 as it comes.
ALTER TABLE accounts ADD COLUMN wide INTEGER NOT NULL DEFAULT 0;
