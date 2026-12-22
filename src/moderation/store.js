// A server's recordings: the rewinds on its Moderation page, as the mod sent them, and the game's textures and players'
// skins they're drawn with. One Durable Object per server, named by its id, so no server's can be another's. What's
// known about each rewind (who, when, the flags) is in the server's Tenant (src/moderation/moderation.js); this only
// holds bytes, and nothing here is looked at.
//
// Assets are named by their hash (src/live/liveview.js) and shared by every rewind that needs them: the textures are a
// few megabytes and the same until the server's game or packs change, so the mod sends only what isn't here yet. An
// asset goes when the last rewind using it does.
//
// Coordinates in a recording are measured from a corner near where it was made (mod/…/hub/Demo.java), so where in the
// world that is can't be worked out from here.
import { DurableObject } from 'cloudflare:workers';

export const ASSET_NAME = /^[0-9a-f]{64}\.(png|json)$/;
export const REWIND_ID = /^[0-9a-f]{16}$/;
export const MAX_PART = 1_500_000; // a row holds 2 MB at most
export const MAX_PARTS = 200;
export const MAX_ASSET = 32 * 1024 * 1024;
export const MAX_ASSETS = 600; // named by one rewind
const CHUNK = 1024 * 1024;

export class RewindStore extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.sql = ctx.storage.sql;
    this.tables();
  }

  tables() {
    this.sql.exec(`
      CREATE TABLE IF NOT EXISTS part (rewind TEXT, n INTEGER, data BLOB, PRIMARY KEY (rewind, n)) WITHOUT ROWID;
      CREATE TABLE IF NOT EXISTS asset (name TEXT, part INTEGER, data BLOB, PRIMARY KEY (name, part)) WITHOUT ROWID;
      CREATE TABLE IF NOT EXISTS uses (rewind TEXT, name TEXT, PRIMARY KEY (rewind, name)) WITHOUT ROWID;
      CREATE INDEX IF NOT EXISTS uses_name ON uses (name);`);
  }

  putPart(id, n, bytes) {
    this.sql.exec('INSERT OR REPLACE INTO part (rewind, n, data) VALUES (?, ?, ?)', id, n, bytes);
  }

  part(id, n) {
    const row = this.sql.exec('SELECT data FROM part WHERE rewind = ? AND n = ?', id, n).toArray()[0];
    return row ? new Uint8Array(row.data) : null;
  }

  // The rewind needs these: notes that it does, and answers which aren't here yet.
  needs(id, names) {
    this.ctx.storage.transactionSync(() => {
      for (const name of names) this.sql.exec('INSERT OR IGNORE INTO uses (rewind, name) VALUES (?, ?)', id, name);
    });
    return names.filter((name) => !this.has(name));
  }

  has(name) {
    return this.sql.exec('SELECT 1 FROM asset WHERE name = ? LIMIT 1', name).toArray().length > 0;
  }

  // Only what some rewind said it needs is taken, so nothing can be left here that nothing would ever delete.
  putAsset(name, bytes) {
    if (!this.sql.exec('SELECT 1 FROM uses WHERE name = ? LIMIT 1', name).toArray().length) return false;
    this.ctx.storage.transactionSync(() => {
      this.sql.exec('DELETE FROM asset WHERE name = ?', name);
      for (let at = 0, part = 0; at < bytes.length || !part; at += CHUNK, part++) {
        this.sql.exec('INSERT INTO asset (name, part, data) VALUES (?, ?, ?)', name, part, bytes.slice(at, at + CHUNK));
      }
    });
    return true;
  }

  asset(name) {
    const parts = this.sql.exec('SELECT data FROM asset WHERE name = ? ORDER BY part', name).toArray().map((r) => new Uint8Array(r.data));
    if (!parts.length) return null;
    if (parts.length === 1) return parts[0];
    const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
    let at = 0;
    for (const p of parts) { out.set(p, at); at += p.length; }
    return out;
  }

  // These rewinds are gone, and with them every asset nothing else uses.
  drop(ids) {
    this.ctx.storage.transactionSync(() => {
      for (const id of ids) {
        this.sql.exec('DELETE FROM part WHERE rewind = ?', id);
        this.sql.exec('DELETE FROM uses WHERE rewind = ?', id);
      }
      this.sql.exec('DELETE FROM asset WHERE name NOT IN (SELECT name FROM uses)');
    });
  }

  size() {
    return this.sql.databaseSize;
  }

  async wipe() {
    await this.ctx.storage.deleteAll();
    this.tables();
  }
}

// env: a server's own (src/core/tenantenv.js), whose REWINDS can only reach that server's.
export const rewindStore = (env) => env.REWINDS.get(env.REWINDS.idFromName('server'));
