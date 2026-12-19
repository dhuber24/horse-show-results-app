// Globals are imported rather than declared ambiently: see `safe-next.test.ts`.
import { describe, expect, it } from '@jest/globals';
import { render, screen } from '@testing-library/react';
import CheckRow, { type VerificationCheck } from './CheckRow';

const membership = (over: Partial<VerificationCheck> = {}): VerificationCheck => ({
  kind: 'exhibitor_membership',
  status: 'unverified',
  current_value: 'A-1',
  expires_at: '2027-06-14',
  lapsed: false,
  association_id: 'apha',
  association_code: 'APHA',
  association_name: 'American Paint Horse Association',
  card: 'Amateur',
  verification_id: null,
  verified_value: null,
  verified_by_name: null,
  verified_at: null,
  note: null,
  ...over,
});

const show = (check: VerificationCheck) =>
  render(<CheckRow label="APHA membership" check={check} busy={false} onVerify={() => {}} onUndo={() => {}} />);

// Migration 232: shown to the office, never a flag.
describe('a membership at the desk', () => {
  it('says which year a calendar-year card is for', () => {
    show(membership({ card_year: 2027, card_year_ended: false }));
    expect(screen.getByText(/Amateur card/).textContent).toBe('Amateur card · for 2027');
  });

  it('says when that year ended before the show', () => {
    show(membership({ card_year: 2026, card_year_ended: true }));
    expect(screen.getByText(/Amateur card/).textContent).toBe('Amateur card · for 2026, ended Dec 31, 2026');
  });

  it('reads a card with no year by its name alone', () => {
    show(membership());
    expect(screen.getByText(/Amateur card/).textContent).toBe('Amateur card');
  });

  it('reads a life membership as one, not as an unknown expiry', () => {
    show(membership({ expires_at: null, lapsed: false, is_life: true }));
    expect(screen.getByText('Life membership — no expiry.')).toBeTruthy();
    expect(screen.queryByText(/standing unknown/)).toBeNull();
  });
});
