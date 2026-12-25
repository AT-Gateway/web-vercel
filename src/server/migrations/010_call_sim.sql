-- Which SIM (0 or 1) a call came in on or went out from; NULL when the phone didn't say.
ALTER TABLE calls ADD COLUMN IF NOT EXISTS sim_slot INTEGER;
