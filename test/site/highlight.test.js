// The marks around what was typed, in the header's player search and the chat log's (highlighted() in
// public/js/dashboard/app.js). The page's script can't be imported, so its one function is read out of it and run here.
import { describe, expect, it } from 'vitest';
import app from '../../public/js/dashboard/app.js?raw';

const source = app.match(/^function highlighted\(text, q\) \{\n[\s\S]*?^\}/m)[0];

describe('highlighted', () => {
  it('stops at once with nothing typed, as when the player search opens', () => {
    // checked in the source before anything runs it: without this line the loop never ends, and takes the test run with it
    expect(source).toMatch(/^function highlighted\(text, q\) \{\n  if \(!q\) return \[text\];/);
  });
});
