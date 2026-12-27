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
  eligibility_name: 'Rider Card',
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

const cardLine = () => screen.queryByText(/^(Rider Card|Skill Level): /)?.closest('p')?.textContent;

// Migrations 232 and 233: shown to the office, never a flag.
describe('a membership at the desk', () => {
  it('gives the membership’s own date and type, and the rider card with its date', () => {
    show(membership({ membership_type: 'Individual', rider_card: card() }));
    expect(screen.getByText('Individual')).toBeTruthy();
    expect(screen.getByText('Membership current through Jun 14, 2027.')).toBeTruthy();
    expect(cardLine()).toBe('Rider Card: Amateur — through Dec 31, 2026');
  });

  it.each([
    [card({ ended: true }), 'Rider Card: Amateur — ended Dec 31, 2026, before the show ends'],
    [card({ name: 'Non Pro', ends_on: null, is_life: true }), 'Rider Card: Non Pro — for life'],
    [card({ name: 'Ranch', ends_on: null, ended: null }), 'Rider Card: Ranch — no expiry given'],
  ])('says when the card runs out: %#', (held, line) => {
    show(membership({ rider_card: held }));
    expect(cardLine()).toBe(line);
  });

  // Migration 245; a server that sends no name yet reads Rider Card.
  it('calls the card what its association does', () => {
    const { unmount } = show(membership({ association_code: 'AQHA', eligibility_name: 'Skill Level', rider_card: card() }));
    expect(cardLine()).toBe('Skill Level: Amateur — through Dec 31, 2026');
    unmount();
    show(membership({ eligibility_name: undefined, rider_card: card() }));
    expect(cardLine()).toBe('Rider Card: Amateur — through Dec 31, 2026');
  });

  it('says a lapsed membership lapsed, whatever its card says', () => {
    show(membership({ expires_at: '2026-06-14', lapsed: true, rider_card: card() }));
    expect(screen.getByText('Membership lapsed Jun 14, 2026, before the show ends.')).toBeTruthy();
    expect(cardLine()).toBe('Rider Card: Amateur — through Dec 31, 2026');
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

// Migration 246: the number and the card in their hand are somebody else's.
describe('a joint membership at the desk', () => {
  it.each([
    [{ is_joint: true, joint_people: [{ name: 'Ann Rider', is_holder: true }] }, 'Joint membership. Primary member: Ann Rider.'],
    [{ is_joint: true, joint_people: [] }, 'Joint membership. The number is the primary member’s, who isn’t at this show.'],
    [{ joint_people: [{ name: 'Bo Rider', is_holder: false }] }, 'Joint members here: Bo Rider.'],
  ])('says whose it is: %#', (over, line) => {
    show(membership(over));
    expect(screen.getByText(line)).toBeTruthy();
  });

  it('says nothing of a membership with one person on it', () => {
    show(membership());
    expect(screen.queryByText(/joint/i)).toBeNull();
  });
});
