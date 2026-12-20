-- Whether a server is public (its PUBLIC setting, which lives in its own object), kept here too so /join can find a
-- public server by its name with no password, and so no two public servers can have the same name (src/core/directory.js
-- publicNameTaken). Filled in from each server's last census (src/site/census.js), which also keeps it in step from now on;
-- making a server public or private writes it straight away (src/site/site.js, src/admin/serveradmin.js, src/site/ops.js).
ALTER TABLE servers ADD COLUMN public INTEGER NOT NULL DEFAULT 0;
UPDATE servers SET public = 1 WHERE id IN (SELECT server_id FROM server_census WHERE json_extract(data, '$.public') = 1);
CREATE INDEX servers_public_name ON servers(lower(trim(name))) WHERE public = 1;
