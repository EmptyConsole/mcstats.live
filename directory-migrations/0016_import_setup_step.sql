-- The /new wizard gained a seventh step, "Import" (5), between connecting the mod and "Network", for owners who bring
-- in history from Plan (optional; the same as Admin → Import data). "Network" moved from 5 to 6 and "Share and finish"
-- from 6 to 7, and 7 now means setup is done. Saved progress moves to match: a server on the Network step is still on
-- it (6), and one that had finished (6) is still finished (7). Earlier steps keep their numbers.
UPDATE wizard SET step = step + 1 WHERE step IN (5, 6);
