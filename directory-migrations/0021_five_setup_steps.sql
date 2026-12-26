-- The /new wizard lost its two optional steps, "Import" (5) and "Network" (6): setup is five steps again, and 5, "Share
-- and finish", now means setup is done. Saved progress moves to match: a server on "Network" or finished (6, 7) is
-- finished (5). One on "Import" (5) goes back to "Connect the mod" (4), since making a key alone put it there and its
-- mod may not have connected yet.
UPDATE wizard SET step = CASE WHEN step >= 6 THEN 5 ELSE 4 END WHERE step >= 5;
