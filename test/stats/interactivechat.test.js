// InteractiveChat's markers (unmark in src/core/util.js): a player's [i] arrives as <chat=<uuid>:[i]:>, and the
// chat log keeps what the player typed, in the plain text and in the styled pieces.
import { describe, expect, it } from 'vitest';
import { call, chatEvent, makeServer, newKey, upload } from '../helpers.js';
import { unmark } from '../../src/core/util.js';

const MARK = '<chat=760937ad-4963-3b6c-b933-bfb699f508f9:[i]:>';

describe('InteractiveChat markers', () => {
  it('unmark puts back what was typed and leaves other text alone', () => {
    expect(unmark(`look ${MARK} and <chat=x:y:>`)).toBe('look [i] and <chat=x:y:>');
    expect(unmark('hi <chat=760937ad-4963-3b6c-b933-bfb699f508f9:<IC^@Rip_shy>:>')).toBe('hi @Rip_shy');
    expect(unmark('<b>not a marker</b>')).toBe('<b>not a marker</b>');
  });

  it('chat with a marker is stored as the player typed it', async () => {
    const s = await makeServer('ic-markers');
    const key = await newKey(s);
    const ev = chatEvent(`check ${MARK}`, { rich: [{ t: 'check ' }, { t: MARK, c: '#55ffff' }] });
    expect((await upload(key, [ev])).status).toBe(200);
    const { messages } = await (await call(`/${s.slug}/api/chat`, { cookie: s.cookie })).json();
    const m = messages.find((x) => x.text.startsWith('check'));
    expect(m.text).toBe('check [i]');
    expect(m.rich.map((p) => p.t).join('')).toBe('check [i]');
  });
});
