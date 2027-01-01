// Sending email: account codes and invitations, through Resend (https://resend.com/docs/api-reference/emails/send-email).
// RESEND_API_KEY is a secret; EMAIL_FROM (a var) must be at a domain verified in Resend.
//
// For local development, EMAIL_DEV_LOG=1 in .dev.vars prints the email to the console instead of sending it.

export async function sendEmail(env, { to, subject, text, html }) {
  if (env.EMAIL_DEV_LOG === '1') {
    console.log(`email to ${to}: ${subject}\n${text}`);
    return true;
  }
  if (!env.RESEND_API_KEY || !env.EMAIL_FROM) {
    console.error('email: RESEND_API_KEY or EMAIL_FROM is not set');
    return false;
  }
  try {
    const res = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: { Authorization: `Bearer ${env.RESEND_API_KEY}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ from: env.EMAIL_FROM, to: [to], subject, text, ...(html && { html }) }),
    });
    if (!res.ok) console.error(`email: Resend answered ${res.status}: ${(await res.text()).slice(0, 300)}`);
    return res.ok;
  } catch (err) {
    console.error('email:', err.message);
    return false;
  }
}

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

// The link in a code email carries the same code, with the address it's for, after the # of /account
// (public/js/site/site.js fills the form in with them). What follows a # is never sent to a server, so the code
// isn't in anyone's logs, and a mail scanner that fetches the link uses nothing up.
export const signInLink = (origin, path, email, code) => `${origin}${path}#${new URLSearchParams({ email, code })}`;

// The code that proves an email address, to make an account or set a new password (src/accounts/account.js).
export function accountCodeEmail(code, link) {
  const what = 'Use it to create your mcstats account, or to set a new password if you already have one.';
  const ends = 'for 10 minutes, once. If you didn’t ask for it, you can ignore this email: nothing changes without the code.';
  return {
    subject: `${code} is your mcstats.live code`,
    text: `Your mcstats.live code is:\n\n    ${code}\n\n${what}\n\nOr open this link to carry on without typing it:\n\n    ${link}\n\nEither works ${ends}\n`,
    html: `<div style="font:16px/1.5 system-ui,-apple-system,'Segoe UI',sans-serif;color:#1a1d21">`
      + `<p>Your mcstats.live code is:</p>`
      + `<p style="font:700 28px/1.2 ui-monospace,Menlo,Consolas,monospace;letter-spacing:4px;margin:16px 0">${esc(code)}</p>`
      + `<p>${what}</p>`
      + `<p style="margin:16px 0"><a href="${esc(link)}" style="display:inline-block;padding:10px 18px;background:#3d8a26;color:#ffffff;font-weight:600;text-decoration:none">Choose a password</a></p>`
      + `<p style="color:#5b6470;font-size:14px">Either works ${ends}</p></div>`,
  };
}

// A server is close to one of its usage limits, or has reached it (src/usage/meter.js alert). list: [{ id, used, limit, level, stored }]
const USAGE = {
  cache: ['World caching', (n) => `${count(n)} MB`, 'nothing new is cached; what’s there stays and is kept up to date'],
  liveview: ['Liveview', (n) => `${count(n)} hours`, 'Liveview is paused; visitors still see the cached world'],
  views: ['Page visits', count, 'visitors’ pages no longer update by themselves; they still open, and members’ pages are unaffected'],
  chat: ['Chat log lines', count, 'new chat messages aren’t added to the chat log; joins and deaths still are'],
  log: ['Stored chat messages', count, 'new chat messages aren’t added to the chat log; joins and deaths still are'],
  rewinds: ['Rewinds', count, 'newly flagged players aren’t recorded'],
};
function count(n) { return Math.floor(n).toLocaleString('en-US'); }
export function usageEmail({ name, link, tier, list, resets }) {
  const over = list.some((m) => m.level === 'over'), one = list.length === 1 ? USAGE[list[0].id][0] : null;
  const pct = (m) => (m.limit > 0 ? Math.floor((m.used / m.limit) * 100) : 100);
  const day = new Date(resets * 1000).toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric', timeZone: 'UTC' });
  const lines = list.map((m) => {
    const [what, show, then] = USAGE[m.id];
    const at = `${what}: ${show(m.used)} of ${show(m.limit)} (${pct(m)}%).`;
    // (this one makes room for itself: src/usage/meter.js rollLog)
    if (m.roll) return `${at} At the limit, the oldest chat messages are deleted to make room for new ones, and can’t be brought back. To keep them, switch that off on the usage page, or save a copy with Admin → Export data.`;
    return `${at}${m.level === 'over' ? ` Until ${m.stored ? 'there’s room again' : 'it resets'}, ${then}.` : ''}`;
  });
  const when = list.some((m) => !m.stored) ? `Weekly limits reset on ${day} at 00:00 UTC.` : '';
  const more = tier === 'partner' ? 'You’re a partner, so tell us if you need more and we’ll raise it.' : 'Partner servers have much higher limits. To become one, get in touch.';
  const reach = 'Discord: emptyconsolegamedev, or email consoleempty@gmail.com.';
  const lead = over ? `${name} has reached a usage limit on mcstats.live.` : `${name} is close to a usage limit on mcstats.live.`;
  const foot = 'You can change who gets these emails, or turn them off, on the same page.';
  return {
    subject: `${name}: ${one ? `${one} ${over ? 'has reached its limit' : `is at ${pct(list[0])}% of its limit`}` : over ? 'usage limits reached' : 'close to its usage limits'}`.replace(/[\r\n]+/g, ' '),
    text: `${lead}\n\n${lines.map((l) => `- ${l}`).join('\n')}\n\n${when ? `${when}\n\n` : ''}See your usage: ${link}\n\n${more} ${reach}\n\n${foot}\n`,
    html: `<div style="font:16px/1.5 system-ui,-apple-system,'Segoe UI',sans-serif;color:#1a1d21"><p>${esc(lead)}</p>`
      + `<ul style="padding-left:20px">${lines.map((l) => `<li>${esc(l)}</li>`).join('')}</ul>${when ? `<p>${esc(when)}</p>` : ''}`
      + `<p style="margin:16px 0"><a href="${esc(link)}" style="display:inline-block;padding:10px 18px;background:#3d8a26;color:#ffffff;font-weight:600;text-decoration:none">See your usage</a></p>`
      + `<p>${esc(more)} Discord: <b>emptyconsolegamedev</b>, or email <a href="mailto:consoleempty@gmail.com">consoleempty@gmail.com</a>.</p>`
      + `<p style="color:#5b6470;font-size:14px">${esc(foot)}</p></div>`,
  };
}

export function passwordChangedEmail(accountUrl) {
  return {
    subject: 'Your mcstats.live password was changed',
    text: `The password of your mcstats account was just changed, and it was signed out everywhere else.\n\nIf that was you, there’s nothing to do.\n\nIf it wasn’t, open ${accountUrl}, choose "Forgot password" and set a new one: that signs out whoever changed it.\n`,
  };
}

// Sent when a Google account is linked to an mcstats account (src/accounts/google.js): by signing in with Google for the
// first time with the same email, or from /account. Like a new password, it's a new way in, so the owner hears of it.
export function googleLinkedEmail(googleEmail, accountUrl) {
  return {
    subject: 'Google sign-in was added to your mcstats.live account',
    text: `Your mcstats.live account can now be signed in to with the Google account ${googleEmail}.\n\nIf that was you, there’s nothing to do.\n\nIf it wasn’t, open ${accountUrl}, choose "Forgot password" and set a new one, then remove Google under "Ways to sign in". A new password signs everyone else out.\n`,
  };
}
