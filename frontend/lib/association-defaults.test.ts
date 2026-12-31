// Globals are imported rather than declared ambiently: see `safe-next.test.ts`.
import { describe, expect, it } from '@jest/globals';
import { defaultsNotes } from './association-defaults';

/** A breed association or club that is not one of the organization's own is asked about
 *  (the owner, 2026-12-30: "The <selected item> is not selected as your organization's
 *  default", then "confirm and proceed" or "Cancel"). */

const options = ['APHA', 'AQHA', 'NSBA'].map((code) => ({ id: code.toLowerCase(), code }));
const notes = (over: Partial<Parameters<typeof defaultsNotes>[0]> = {}) =>
  defaultsNotes({ defaults: ['apha'], picked: ['apha', 'aqha'], options, ...over }).map(({ line, asks }) => [
    line,
    asks,
  ]);
const NOT_DEFAULT = 'The AQHA is not selected as your organization’s default.';

describe('a breed association or club beside the organization’s defaults', () => {
  it('asks about one that is no default', () => {
    expect(notes()).toEqual([[NOT_DEFAULT, true]]);
    expect(notes({ picked: ['apha'] })).toEqual([]);
  });

  it('says it without asking once confirmed, or saved on the show', () => {
    expect(notes({ settled: ['aqha'] })).toEqual([[NOT_DEFAULT, false]]);
  });

  it('says it is the bill’s where the bill names it, and asks nobody', () => {
    expect(notes({ onBill: ['aqha'] })).toEqual([[`From the show bill. ${NOT_DEFAULT}`, false]]);
  });

  it('says a default that is not checked, without asking', () => {
    expect(notes({ picked: [] })).toEqual([
      ['The APHA is your organization’s default, and is not selected for this show.', false],
    ]);
  });

  it('has nothing to say of an organization that has not answered', () => {
    expect(notes({ defaults: [] })).toEqual([]);
    // Nor of one whose only answer is no longer offered.
    expect(notes({ defaults: ['gone'] })).toEqual([]);
  });
});
