// Globals are imported rather than declared ambiently: see `safe-next.test.ts`.
import { describe, expect, it } from '@jest/globals';
import {
  groupTotalCents,
  moveMember,
  parseEmails,
  refusalText,
  stallLineText,
  stallsLocked,
  type StallGroup,
} from './stall-groups';

const group = (over: Partial<StallGroup> = {}): StallGroup => ({
  id: 'g',
  name: 'Smith Barn',
  notes: null,
  pays: 'each',
  you_lead: false,
  leader: { exhibitor_id: 'jane', name: 'Jane Smith' },
  members: [],
  invites: [],
  others_booked: {},
  checks: [],
  ...over,
});

describe('stallsLocked', () => {
  it('locks a member of a group whose leader pays', () => {
    expect(stallsLocked(group({ pays: 'leader' }))).toBe(true);
  });
  it('never the leader, a group where each pays, or nobody in a group', () => {
    expect(stallsLocked(group({ pays: 'leader', you_lead: true }))).toBe(false);
    expect(stallsLocked(group({ pays: 'each' }))).toBe(false);
    expect(stallsLocked(null)).toBe(false);
  });
});

describe('parseEmails', () => {
  it('takes addresses one per line or separated, lowercased and each once', () => {
    expect(parseEmails('Kim@Example.com, lee@example.com;\nkim@example.com  <ann@example.org>')).toEqual({
      emails: ['kim@example.com', 'lee@example.com', 'ann@example.org'],
      bad: [],
    });
  });
  it('names what is not an address', () => {
    expect(parseEmails('kim@example.com kim lee@')).toEqual({ emails: ['kim@example.com'], bad: ['kim', 'lee@'] });
  });
});

describe('moveMember', () => {
  it('swaps a member with the one above or below', () => {
    expect(moveMember(['a', 'b', 'c'], 'b', -1)).toEqual(['b', 'a', 'c']);
    expect(moveMember(['a', 'b', 'c'], 'b', 1)).toEqual(['a', 'c', 'b']);
  });
  it('leaves the order alone at either end', () => {
    expect(moveMember(['a', 'b'], 'a', -1)).toEqual(['a', 'b']);
    expect(moveMember(['a', 'b'], 'b', 1)).toEqual(['a', 'b']);
  });
});

describe('the group in money and words', () => {
  const stall = { show_fee_id: 'f', label: 'Box stall', period: 'Full show', kind: 'box', quantity: 2, rate_cents: 13000, amount_cents: 26000 };
  it('adds up everybody’s stalls', () => {
    const member = { exhibitor_id: 'x', name: 'X', is_leader: false, you: false, at_show: true, horses: [], stalls: [stall], stalls_cents: 26000 };
    expect(groupTotalCents(group({ members: [member, { ...member, exhibitor_id: 'y', stalls_cents: 5500 }] }))).toBe(31500);
  });
  it('says a stall line with its count and period', () => {
    expect(stallLineText(stall)).toBe('2 × Box stall · Full show');
    expect(stallLineText({ ...stall, quantity: 1, label: 'Box stall — Full show' })).toBe('Box stall — Full show');
  });
  it('reads the server’s refusal', () => {
    expect(refusalText({ detail: { code: 'X', message: 'No.' } }, 'fallback')).toBe('No.');
    expect(refusalText({ detail: 'Plain.' }, 'fallback')).toBe('Plain.');
    expect(refusalText(null, 'fallback')).toBe('fallback');
  });
});
