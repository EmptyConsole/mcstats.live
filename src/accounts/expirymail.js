// The emails about pages nobody uses (src/accounts/expiry.js): one that was never linked to a Minecraft server, and one whose mod
// hasn't been heard from. Each is sent twice, the second time (last) a day before the page is deleted.
import { esc } from './email.js';

const P = 'margin:0 0 14px';
const CODE = 'font:600 14px/1.5 ui-monospace,Menlo,Consolas,monospace';
const button = (href, text) => `<p style="margin:20px 0"><a href="${esc(href)}" style="display:inline-block;padding:10px 18px;background:#3d8a26;color:#ffffff;font-weight:600;text-decoration:none">${esc(text)}</a></p>`;
const wrap = (...parts) => `<div style="font:16px/1.5 system-ui,-apple-system,'Segoe UI',sans-serif;color:#1a1d21;max-width:600px">${parts.join('')}</div>`;
const p = (text) => `<p style="${P}">${text}</p>`;
const small = (text) => `<p style="color:#5b6470;font-size:14px;margin:0 0 10px">${text}</p>`;
const line = (s) => s.replace(/[\r\n]+/g, ' ');

// "Friday, January 8", in the server's time zone
export function dayText(ts, tz) {
  const opts = { weekday: 'long', month: 'long', day: 'numeric' };
  try { return new Date(ts * 1000).toLocaleDateString('en-US', { ...opts, timeZone: tz }); } catch { return new Date(ts * 1000).toLocaleDateString('en-US', { ...opts, timeZone: 'UTC' }); }
}

const QUESTIONS = 'Questions? Just reply to this email.'; // (REPLY_TO in email.js)

export function unlinkedEmail({ name, slug, origin, deletes_at, tz, last, code }) {
  const setup = `${origin}/new?server=${encodeURIComponent(slug)}`, day = dayText(deletes_at, tz);
  const lead = last
    ? `This is the last reminder: ${name} on mcstats.live isn’t linked to a Minecraft server yet, so its page will be deleted tomorrow, ${day}.`
    : `You made a page for ${name} on mcstats.live, but it isn’t linked to your Minecraft server yet. Linking takes a few minutes.`;
  const why = 'Once it’s linked, the page won’t be deleted. We only remove pages nobody is using, to save space.';
  const when = `If it isn’t linked by ${day}, the page will be deleted and its address, ${origin.replace(/^https?:\/\//, '')}/${slug}, will be free for someone else. You can always make a new one.`;
  const steps = [
    ['Download the mod', `Get the file for your server’s software and Minecraft version: ${setup}`, `Get the file for your server’s software and Minecraft version from <a href="${esc(setup)}">your setup page</a>.`],
    ['Add it to your server', 'Put it in the mods folder (plugins on Paper), then restart the server.', 'Put it in the <b>mods</b> folder (<b>plugins</b> on Paper), then restart the server.'],
    ['Run this command', `In the server console, or in game as an operator:\n\n       ${code.command}`, `In the server console, or in game as an operator:<br><span style="display:inline-block;margin-top:6px;padding:8px 12px;background:#eef1f4;${CODE}">${esc(code.command)}</span>`],
  ];
  const foot = 'The command is only for your server, so don’t share it. If you didn’t mean to make this page, there’s nothing to do.';
  return {
    subject: line(last ? `Last reminder: ${name} will be deleted tomorrow unless you link it` : `Finish linking ${name} to mcstats.live`),
    text: `${lead}\n\n${last ? `${why}\n\n` : ''}${steps.map(([t, x], i) => `${i + 1}. ${t}\n   ${x}`).join('\n\n')}\n\n${last ? '' : `${when}\n\n${why}\n\n`}${foot}\n\n${QUESTIONS}\n`,
    html: wrap(p(esc(lead)), last ? p(`<b>${esc(why)}</b>`) : '',
      `<ol style="padding-left:22px;margin:0 0 14px">${steps.map(([t, , x]) => `<li style="margin:0 0 12px"><b>${t}</b><br>${x}</li>`).join('')}</ol>`,
      button(setup, 'Open your setup page'), last ? '' : p(esc(when)) + p(esc(why)), small(esc(foot)), small(esc(QUESTIONS))),
  };
}

export function inactiveEmail({ name, slug, origin, deletes_at, since, tz, last }) {
  const page = `${origin}/${slug}`, day = dayText(deletes_at, tz), heard = dayText(since, tz);
  const setup = `${origin}/new?server=${encodeURIComponent(slug)}&step=3`, copy = `${page}#/admin/export`;
  const lead = last
    ? `This is the last reminder: ${name}’s page on mcstats.live, and every stat on it, will be deleted tomorrow, ${day}.`
    : `mcstats.live hasn’t heard from ${name} since ${heard}. If that doesn’t change, its page and every stat on it will be deleted on ${day}.`;
  const why = 'We remove pages 30 days after their mod goes quiet, to save space. Once the mod connects again, even for a minute, the page won’t be deleted.';
  const steps = [
    ['Server turned off?', 'Start it with the mod installed. That’s all it takes.', 'Start it with the mod installed. That’s all it takes.'],
    ['Mod removed, or a new host?', `Install it and link it again: ${setup}`, `<a href="${esc(setup)}">Install it and link it again</a>.`],
    ['Finished with the page?', `There’s nothing to do. To keep a copy of its stats, export them first: ${copy}`, `There’s nothing to do. To keep a copy of its stats, <a href="${esc(copy)}">export them first</a>.`],
  ];
  const gone = 'Deleted stats can’t be brought back.';
  return {
    subject: line(last ? `Last reminder: ${name}’s stats will be deleted tomorrow` : `${name}’s stats will be deleted on ${day} unless its mod reconnects`),
    text: `${lead}\n\n${why}\n\n${steps.map(([t, x]) => `- ${t} ${x}`).join('\n')}\n\n${gone}\n\n${page}\n\n${QUESTIONS}\n`,
    html: wrap(p(esc(lead)), p(last ? `<b>${esc(why)}</b>` : esc(why)),
      `<ul style="padding-left:20px;margin:0 0 14px">${steps.map(([t, , x]) => `<li style="margin:0 0 8px"><b>${t}</b> ${x}</li>`).join('')}</ul>`,
      p(esc(gone)), button(page, `Open ${name}`), small(esc(QUESTIONS))),
  };
}

// A message to a server's owners, written by the people who run the site (src/site/messages.js). Plain text: what they typed
// is never HTML, and its line breaks are kept.
export function operatorEmail({ name, slug, origin, subject, body }) {
  const foot = `You got this because you own ${name} (${origin}/${slug}) on mcstats.live. Whoever wrote it can’t see your email address. If you reply, your reply goes to consoleempty@gmail.com and shows it.`;
  return {
    subject: line(subject),
    text: `${body}\n\n--\n${foot}\n`,
    html: wrap(`<div style="white-space:pre-wrap;margin:0 0 20px">${esc(body)}</div>`, small(esc(foot))),
  };
}
