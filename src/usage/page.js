// Admin → Usage: what the server has used of its limits this week, and who's emailed about them (public/js/dashboard/app.js).
//
//   GET  /api/admin/usage   { tier, week: { from, resets }, since, metrics: [{ id, stored, used, limit, level }], tiers, history, alerts, roll, can }
//        limit: null for one that's only counted (hours played)
//        since: when counting began, if that's this week (page visits and Liveview hours from before it aren't in the numbers)
//        tiers: every tier's own limits; can: whether whoever asks may change the alerts
//        roll: { on, from }: whether the oldest chat messages are deleted once the log is nearly full, and when that may begin, if it's yet to
//   POST /api/admin/usage   { near?, over?, to?, roll? }   the emails: at 90%, at the limit, to 'owner' or 'admins'; and roll on or off
//
// For the server's admins. Limits aren't theirs to change: the site's operators do that on /internal/servers.
import { canManage, loadPerms } from '../accounts/roles.js';
import { limit, tooMany } from '../core/limiter.js';
import { json } from '../core/util.js';
import { METRIC_IDS, METRICS, TIERS, WEEK, weekOf, weekStart } from './limits.js';
import { ALERT_TO, alertsOf } from './meter.js';

// t: the Tenant (src/core/tenant.js)
export async function handleUsage(t, request, url, who) {
  const perms = await loadPerms(t.serverEnv(), who);
  if (!who.email || !perms.admin) return json({ error: 'forbidden' }, 403);
  const state = () => {
    const week = weekOf(Math.floor(Date.now() / 1000)), from = weekStart(week), since = Number(t.settings.USAGE_SINCE) || 0;
    return json({
      tier: t.meter.tier(), week: { from, resets: from + WEEK }, since: since > from ? since : null,
      metrics: t.meter.now(week), history: t.meter.history(),
      tiers: Object.fromEntries(TIERS.map((tier) => [tier, Object.fromEntries(METRIC_IDS.map((k) => [k, METRICS[k][tier]]))])),
      alerts: alertsOf(t.settings.USAGE_ALERTS), can: canManage(perms),
      roll: { on: t.settings.CHAT_ROLL_OFF !== '1', from: t.meter.rollFrom() > Date.now() / 1000 ? t.meter.rollFrom() : null },
    });
  };
  if (request.method === 'GET') {
    await t.meter.askRelays(); // what's kept of its world, as it is now
    return state();
  }
  if (request.method !== 'POST') return json({ error: 'method not allowed' }, 405);
  const origin = request.headers.get('Origin');
  if (origin && origin !== url.origin) return json({ error: 'wrong origin' }, 403);
  if (!(request.headers.get('Content-Type') || '').startsWith('application/json')) return json({ error: 'expected JSON' }, 415);
  if (!canManage(perms)) return json({ error: 'Only the server’s owners and admins can change this.' }, 403);
  const raw = await request.text();
  let b = null;
  try { b = raw.length <= 1024 ? JSON.parse(raw) : null; } catch { /* below */ }
  if (!b || typeof b !== 'object' || Array.isArray(b) || (b.near !== undefined && typeof b.near !== 'boolean') || (b.over !== undefined && typeof b.over !== 'boolean')
    || (b.roll !== undefined && typeof b.roll !== 'boolean')
    || (b.to !== undefined && !ALERT_TO.includes(b.to))) return json({ error: 'expected { near, over, to, roll }' }, 400);
  const few = await limit(t.env, [[`usage-alerts:${t.id}`, 60, 600]]);
  if (!few.ok) return tooMany(few.retry);
  const { near, over, to } = b;
  t.put('USAGE_ALERTS', JSON.stringify({ ...alertsOf(t.settings.USAGE_ALERTS), ...(near !== undefined && { near }), ...(over !== undefined && { over }), ...(to && { to }) }));
  if (b.roll !== undefined) t.put('CHAT_ROLL_OFF', b.roll ? '' : '1');
  t.load();
  return state();
}
