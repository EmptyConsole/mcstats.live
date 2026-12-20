// Extensions used to be called add-ons (src/pages/extensions.js): what was stored, linked or sent under the old names
// still works. The Tenant's schema v11 renames the settings and a saved layout's sections, src/pages/layout.js reads the old
// section ids, /addons/ redirects to /extensions/, and Admin → Server still takes the old field names.
import { env, runInDurableObject } from 'cloudflare:test';
import { describe, expect, it } from 'vitest';
import { call, idCookie, makeServer } from '../helpers.js';
import { migrate } from '../../src/core/schema.js';
import { cleanLayout } from '../../src/pages/layout.js';

const tenant = (s) => env.TENANT.get(env.TENANT.idFromName(s.id));
const settings = (server, cookie, body) => call(`/${server.slug}/api/admin/server`, { method: body ? 'POST' : 'GET', cookie, body });

describe('extensions were add-ons', () => {
  it('a server’s old ADDONS, ADDON_OPTS and ADDONS_AUTO settings and layout ids become the new ones', async () => {
    const a = await makeServer('ext-rename');
    const layout = { player: [{ id: 'combat', w: 'wide' }, { id: 'addon', w: 'narrow' }, { id: 'addonwide', w: 'full', title: 'More' }] };
    const after = await runInDurableObject(tenant(a), (obj, state) => {
      const sql = state.storage.sql;
      for (const k of ['EXTENSIONS', 'EXTENSION_OPTS', 'EXTENSIONS_AUTO', 'LAYOUT']) sql.exec('DELETE FROM settings WHERE key = ?', k);
      sql.exec("INSERT INTO settings (key, value) VALUES ('ADDONS', 'mmocore'), ('ADDON_OPTS', ?), ('ADDONS_AUTO', 'luckperms'), ('LAYOUT', ?)",
        JSON.stringify({ mmocore: { notab: true } }), JSON.stringify(layout));
      sql.exec("UPDATE _meta SET value = '10' WHERE key = 'schema_version'");
      migrate(state.storage);
      return Object.fromEntries(sql.exec("SELECT key, value FROM settings WHERE key LIKE 'ADDON%' OR key LIKE 'EXTENSION%' OR key = 'LAYOUT'").toArray().map((r) => [r.key, r.value]));
    });
    expect(after.ADDONS).toBeUndefined();
    expect(after.ADDON_OPTS).toBeUndefined();
    expect(after.EXTENSIONS).toBe('mmocore');
    expect(JSON.parse(after.EXTENSION_OPTS)).toEqual({ mmocore: { notab: true } });
    expect(after.EXTENSIONS_AUTO).toBe('luckperms');
    expect(JSON.parse(after.LAYOUT).player.map((s) => s.id)).toEqual(['combat', 'extension', 'extensionwide']);
  });

  it('a layout with the old section ids keeps their places, widths and titles', () => {
    const l = cleanLayout({ player: [{ id: 'addonwide', w: 'half', title: 'RPG' }, { id: 'addon', w: 'wide', hide: true }] });
    expect(l.player.slice(0, 2)).toEqual([{ id: 'extensionwide', w: 'half', title: 'RPG' }, { id: 'extension', w: 'wide', hide: true }]);
    expect(l.player.some((s) => s.id === 'addon' || s.id === 'addonwide')).toBe(false);
  });

  it('/addons/ redirects to the same file under /extensions/', async () => {
    const js = await call('/addons/mmocore/addon.js');
    expect(js.status).toBe(301);
    expect(js.headers.get('Location')).toBe('/extensions/mmocore/extension.js');
    expect((await call('/addons/eggsmp/addon.css')).headers.get('Location')).toBe('/extensions/eggsmp/extension.css');
    expect((await call('/addons/eggsmp/eggdata.js')).headers.get('Location')).toBe('/extensions/eggsmp/eggdata.js');
  });

  it('Admin → Server still takes addons and addon_options', async () => {
    const a = await makeServer('ext-old-fields');
    const owner = await idCookie(a, a.owner);
    const on = await (await settings(a, owner, { addons: ['mmocore'] })).json();
    expect(on.extensions).toEqual(['mmocore']);
    const set = await settings(a, owner, { addon_options: { mmocore: { notab: true } } });
    expect(set.status).toBe(200);
    expect((await set.json()).extension_options.find((o) => o.extension === 'mmocore' && o.key === 'notab').value).toBe(true);
    // a stranger still can't, by either name
    expect((await settings(a, null, { addons: [] })).status).toBe(401);
  });
});
