import { describe, expect, it } from '@jest/globals';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import ShowCompanyStaff, { type ShowCompanyStaffPayload } from './ShowCompanyStaff';

declare const jest: typeof import('@jest/globals').jest;

/**
 * Bringing somebody to one show by email. The picker lists an office's own people
 * and nobody else (2026-12-13), so the address is the only way in for a secretary
 * from outside: straight onto the show with an account, by a link with none.
 */

const staff = (guests: ShowCompanyStaffPayload['guests'] = []): ShowCompanyStaffPayload => ({
  company: { id: 'c1', name: 'Prairie Paint Club', personal: false, members: [], join_requests: [] },
  can_manage: true,
  adds_directly: true,
  can_change: false,
  choices: [],
  suggested_company_id: null,
  guests,
});

const jane = { user_id: 'u9', full_name: 'Jane Outside', email: 'jane@example.com', role: 'SHOW_SECRETARY' };

function mockFetch(invite: { ok: boolean; body: unknown }, after = staff([jane])) {
  const fetchMock = jest.fn(async (input: unknown) => {
    const url = String(input);
    return url === '/api/user-invites'
      ? { ok: invite.ok, status: invite.ok ? 201 : 409, json: async () => invite.body }
      : { ok: true, status: 200, json: async () => after };
  });
  (global as unknown as { fetch: unknown }).fetch = fetchMock;
  return fetchMock;
}

function openInvite(isAdmin = false) {
  render(
    <ShowCompanyStaff
      showId="s1"
      initial={staff()}
      availableManagers={[]}
      availableSecretaries={[{ id: 'u2', full_name: 'Sam Ours', email: 'sam@example.com', role: 'SHOW_SECRETARY' }]}
      isAdmin={isAdmin}
    />,
  );
  fireEvent.click(screen.getByRole('button', { name: /^Show Staff/ }));
  fireEvent.click(screen.getByRole('button', { name: '+ Add someone for this show only' }));
}

function fillAndSend() {
  fireEvent.click(screen.getByRole('button', { name: 'Invite by email' }));
  fireEvent.change(screen.getByLabelText('Role'), { target: { value: 'SHOW_SECRETARY' } });
  fireEvent.change(screen.getByLabelText('First name'), { target: { value: 'Jane' } });
  fireEvent.change(screen.getByLabelText('Last name'), { target: { value: 'Outside' } });
  fireEvent.change(screen.getByLabelText('Email'), { target: { value: 'jane@example.com' } });
  fireEvent.click(screen.getByRole('button', { name: 'Send invite' }));
}

describe('inviting somebody to one show', () => {
  it('says the picker lists only the office’s own people, except to an admin', () => {
    openInvite();
    expect(screen.getByText(/Only people from your own organizations are listed/)).toBeTruthy();
  });

  it('does not say so to an admin, who picks from everybody', () => {
    openInvite(true);
    expect(screen.queryByText(/Only people from your own organizations are listed/)).toBeNull();
  });

  it('puts a secretary who has an account on the show, with no link to share', async () => {
    const fetchMock = mockFetch({ ok: true, body: { added_name: 'Jane Outside' } });
    openInvite();
    fillAndSend();
    await waitFor(() => expect(screen.getByRole('status').textContent).toContain('Jane Outside already has a GaitDesk account'));
    expect(screen.getByText(/jane@example\.com · Show Secretary/)).toBeTruthy();
    expect(screen.queryByLabelText('Invite link')).toBeNull();
    expect(screen.queryByText('Invited, not signed up yet')).toBeNull();
    expect(fetchMock.mock.calls.map((c) => c[0])).toEqual(['/api/user-invites', '/api/shows/s1/company-staff']);
  });

  it('gives a link for somebody with no account', async () => {
    mockFetch({
      ok: true,
      body: {
        id: 'i1', email: 'jane@example.com', first_name: 'Jane', last_name: 'Outside', role: 'SHOW_SECRETARY',
        expires_at: '2026-12-27T00:00:00Z', accept_url: 'https://example.com/invite/abc',
      },
    });
    openInvite();
    fillAndSend();
    await waitFor(() => expect((screen.getByLabelText('Invite link') as HTMLInputElement).value).toBe('https://example.com/invite/abc'));
    expect(screen.getByText('Invited, not signed up yet')).toBeTruthy();
    expect(screen.queryByRole('status')).toBeNull();
  });

  it('keeps the form open on a refusal, with what to do instead', async () => {
    mockFetch({ ok: false, body: { detail: 'Jane Outside already works this show.' } });
    openInvite();
    fillAndSend();
    await waitFor(() => expect(screen.getByRole('alert').textContent).toBe('Jane Outside already works this show.'));
    expect((screen.getByLabelText('Email') as HTMLInputElement).value).toBe('jane@example.com');
  });
});
