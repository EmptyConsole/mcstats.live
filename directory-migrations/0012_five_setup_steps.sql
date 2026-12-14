-- The /new wizard went from seven steps to five: "Connect the mod" and "First upload" became one step (4), and
-- "Optional setup" and "Done" became the last one (5, which means setup is done). Saved progress moves to match:
-- a server waiting for its first upload (old 5) is on step 4; one past it (old 6 or 7) is on the last step.
UPDATE wizard SET step = CASE WHEN step >= 6 THEN 5 WHEN step = 5 THEN 4 ELSE step END;
