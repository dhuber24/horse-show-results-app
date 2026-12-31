// Globals are imported rather than declared ambiently: see `safe-next.test.ts`.
import { describe, expect, it } from '@jest/globals';
import { addedLine, confirmationLine, isBlank, newStaffProblem, NO_NEW_STAFF, type StaffAdded } from './new-staff';

const KIM = { first_name: 'Kim', last_name: 'New', email: 'kim@example.com', join: true };
const added = (over: Partial<StaffAdded> = {}): StaffAdded => ({
  user_id: 'u1',
  added_name: 'Kim New',
  email: 'kim@example.com',
  role: 'SHOW_SECRETARY',
  joined: null,
  unconfirmed: true,
  email_sent: true,
  accept_url: 'https://example.com/invite/abc',
  ...over,
});

describe('somebody new for a show’s staff', () => {
  it('needs a name, and an address to send the confirmation to', () => {
    expect(isBlank(NO_NEW_STAFF)).toBe(true);
    expect(isBlank({ ...NO_NEW_STAFF, last_name: 'New' })).toBe(false);
    expect(newStaffProblem(KIM)).toBeNull();
    expect(newStaffProblem({ ...KIM, first_name: ' ' })).toBe('Type their first and last name.');
    expect(newStaffProblem({ ...KIM, email: 'kim@example' })).toMatch(/email address/);
  });

  it('is told where they work now', () => {
    expect(addedLine(added())).toBe('Kim New works this show now.');
    expect(addedLine(added({ joined: 'Paint Club' }))).toBe(
      'Kim New is on Paint Club’s staff, and works every show it runs.',
    );
    expect(addedLine(added({ unconfirmed: false }))).toBe(
      'Kim New already has a GaitDesk account, and works this show now.',
    );
  });

  it('is told what became of the email', () => {
    expect(confirmationLine(added())).toBe(
      'We emailed kim@example.com a link to confirm the account and choose a password.',
    );
    expect(confirmationLine(added({ email_sent: false }))).toMatch(
      /^The email to kim@example.com could not be sent. Give them/,
    );
    expect(confirmationLine(added({ email_sent: null }))).toMatch(
      /^Email isn’t set up here, so nothing was sent. Give/,
    );
    // Another office's shows are on the account too, so its link is not this one's to see.
    expect(confirmationLine(added({ email_sent: null, accept_url: null }))).toBe(
      'Email isn’t set up here, so nothing was sent.',
    );
  });
});
