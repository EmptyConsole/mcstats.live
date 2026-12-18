-- The /new wizard gained a sixth step, "Network" (5), for owners whose page covers several Minecraft servers; "Share
-- and finish" moved from 5 to 6, and 6 now means setup is done. Saved progress moves to match: a server that had
-- reached the last step (5) is still on the last one (6). Anything earlier keeps its number.
UPDATE wizard SET step = 6 WHERE step = 5;
