// Globals are imported rather than declared ambiently: see `safe-next.test.ts`.
import { describe, expect, it } from '@jest/globals';
import { render, screen } from '@testing-library/react';
import CheckRow, { type CheckCard, type VerificationCheck } from './CheckRow';

const membership = (over: Partial<VerificationCheck> = {}): VerificationCheck => ({
  kind: 'exhibitor_membership',
  status: 'unverified',
  current_value: 'A-1',
  expires_at: '2027-06-14',
  lapsed: false,
  association_id: 'apha',
  association_code: 'APHA',
  association_name: 'American Paint Horse Association',
  verification_id: null,
  verified_value: null,
  verified_by_name: null,
  verified_at: null,
  note: null,
  ...over,
});

const card = (over: Partial<CheckCard> = {}): CheckCard => ({
  name: 'Amateur', ends_on: '2026-12-31', is_life: false, ended: false, ...over,
});

const show = (check: VerificationCheck) =>
  render(<CheckRow label="APHA membership" check={check} busy={false} onVerify={() => {}} onUndo={() => {}} />);

const cardLine = () => screen.queryByText(/ card$/)?.closest('p')?.textContent;

// Migrations 232 and 233: shown to the office, never a flag.
describe('a membership at the desk', () => {
  it('gives the membership’s own date and type, and the rider card with its date', () => {
    show(membership({ membership_type: 'Individual', rider_card: card() }));
    expect(screen.getByText('Individual')).toBeTruthy();
    expect(screen.getByText('Membership current through Jun 14, 2027.')).toBeTruthy();
    expect(cardLine()).toBe('Amateur card — through Dec 31, 2026');
  });

  it.each([
    [card({ ended: true }), 'Amateur card — ended Dec 31, 2026, before the show ends'],
    [card({ name: 'Non Pro', ends_on: null, is_life: true }), 'Non Pro card — for life'],
    [card({ name: 'Ranch', ends_on: null, ended: null }), 'Ranch card — no expiry given'],
  ])('says when the card runs out: %#', (held, line) => {
    show(membership({ rider_card: held }));
    expect(cardLine()).toBe(line);
  });

  it('says a lapsed membership lapsed, whatever its card says', () => {
    show(membership({ expires_at: '2026-06-14', lapsed: true, rider_card: card() }));
    expect(screen.getByText('Membership lapsed Jun 14, 2026, before the show ends.')).toBeTruthy();
    expect(cardLine()).toBe('Amateur card — through Dec 31, 2026');
  });

  it('reads a membership with no card, or from a server that sends none', () => {
    const { unmount } = show(membership({ rider_card: null }));
    expect(cardLine()).toBeUndefined();
    unmount();
    show(membership());
    expect(cardLine()).toBeUndefined();
    expect(screen.getByText('A-1')).toBeTruthy();
  });

  // WSCA and MNSPHC number nobody (migration 233): the server sends "member".
  it('can sign off a membership that has no number', () => {
    show(membership({ current_value: 'member', association_code: 'WSCA' }));
    expect(screen.getByText('member')).toBeTruthy();
    expect((screen.getByRole('button', { name: 'I inspected it' }) as HTMLButtonElement).disabled).toBe(false);
  });

  it('reads a life membership as one, not as an unknown expiry', () => {
    show(membership({ expires_at: null, lapsed: false, is_life: true }));
    expect(screen.getByText('Life membership, no expiry.')).toBeTruthy();
    expect(screen.queryByText(/No membership expiry on file/)).toBeNull();
  });
});
