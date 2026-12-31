import { beforeEach, describe, expect, it } from '@jest/globals';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import ShowCompanyStaff, { type PendingInvite, type ShowCompanyStaffPayload } from './ShowCompanyStaff';

declare const jest: typeof import('@jest/globals').jest;
jest.mock('next/navigation', () => ({ useRouter: () => ({ refresh: jest.fn(), push: jest.fn() }) }));

/**
 * *Create new* on a show's staff, the same as on New Show's first step (the owner,
 * 2026-12-30): somebody new is on the show at once and emailed to confirm their
 * account, and is marked until they have. The picker lists an office's own people and
 * nobody else (2026-12-13), so it is also how a secretary with an account comes in from
 * outside.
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
const made = {
  user_id: 'u9',
  added_name: 'Jane Outside',
  email: 'jane@example.com',
  role: 'SHOW_SECRETARY',
  joined: null,
  unconfirmed: true,
  email_sent: true,
  accept_url: 'https://example.com/invite/abc',
};
const waiting: PendingInvite = {
  id: 'i1',
  email: 'jane@example.com',
  first_name: 'Jane',
  last_name: 'Outside',
  role: 'SHOW_SECRETARY',
  expires_at: '2027-01-12T00:00:00Z',
  confirms_user_id: 'u9',
};

let sent: { url: string; body: unknown }[] = [];
beforeEach(() => {
  sent = [];
});

function mockFetch(
  create: { ok: boolean; body: unknown },
  after = staff([jane]),
  invites: PendingInvite[] = [waiting],
) {
  (global as unknown as { fetch: unknown }).fetch = jest.fn(async (input: unknown, init?: unknown) => {
    const url = String(input);
    const raw = (init as { body?: string } | undefined)?.body;
    if (raw) sent.push({ url, body: JSON.parse(raw) });
    if (url === '/api/user-invites' || url.startsWith('/api/user-invites/confirm/'))
      return { ok: create.ok, status: create.ok ? 201 : 409, json: async () => create.body };
    return {
      ok: true,
      status: 200,
      json: async () => (url.startsWith('/api/user-invites/by-show/') ? invites : after),
    };
  });
}

function draw({ isAdmin = false, initial = staff(), pendingInvites = [] as PendingInvite[] } = {}) {
  render(
    <ShowCompanyStaff
      showId="s1"
      initial={initial}
      availableManagers={[]}
      availableSecretaries={[{ id: 'u2', full_name: 'Sam Ours', email: 'sam@example.com', role: 'SHOW_SECRETARY' }]}
      pendingInvites={pendingInvites}
      isAdmin={isAdmin}
    />,
  );
  fireEvent.click(screen.getByRole('button', { name: /^Show Staff/ }));
}

const press = (name: string) => fireEvent.click(screen.getByRole('button', { name }));

function fillAndCreate(role = 'SHOW_SECRETARY') {
  press('+ Add show staff');
  press('Create new');
  fireEvent.change(screen.getByLabelText('Role'), { target: { value: role } });
  fireEvent.change(screen.getByLabelText('First name'), { target: { value: 'Jane' } });
  fireEvent.change(screen.getByLabelText('Last name'), { target: { value: 'Outside' } });
  fireEvent.change(screen.getByLabelText('Email'), { target: { value: 'jane@example.com' } });
  press('Create');
}

describe('adding show staff', () => {
  it('says the picker lists only the office’s own people, except to an admin', () => {
    draw();
    press('+ Add show staff');
    expect(screen.getByText(/Only people from your own organizations are listed. Use Create new/)).toBeTruthy();
  });

  it('does not say so to an admin, who picks from everybody', () => {
    draw({ isAdmin: true });
    press('+ Add show staff');
    expect(screen.queryByText(/Only people from your own organizations are listed/)).toBeNull();
  });

  it('puts somebody new on the show at once, and says the email went', async () => {
    mockFetch({ ok: true, body: { ...made, joined: 'Prairie Paint Club' } });
    draw();
    fillAndCreate();
    await waitFor(() =>
      expect(screen.getByRole('status').textContent).toContain('We emailed jane@example.com a link to confirm'),
    );
    expect(sent[0]).toMatchObject({
      url: '/api/user-invites',
      body: { first_name: 'Jane', role: 'SHOW_SECRETARY', show_id: 's1', join_organization: true },
    });
    expect(screen.getByText(/jane@example\.com · Show Secretary/)).toBeTruthy();
    expect(screen.getByText(/^Not confirmed yet/)).toBeTruthy();
    // The email went, so there is no link to hand over.
    expect(screen.queryByLabelText('Link to confirm the account')).toBeNull();
  });

  it('gives the link when the email did not go', async () => {
    mockFetch({ ok: true, body: { ...made, email_sent: false } });
    draw();
    fillAndCreate();
    const link = await screen.findByLabelText<HTMLInputElement>('Link to confirm the account');
    expect(link.value).toBe('https://example.com/invite/abc');
  });

  it('asks about the organization’s staff for a secretary alone, and leaves it out when unchecked', async () => {
    mockFetch({ ok: true, body: made });
    draw();
    press('+ Add show staff');
    press('Create new');
    const join = () => screen.queryByRole<HTMLInputElement>('checkbox', { name: /Prairie Paint Club’s staff/ });
    expect(join()?.checked).toBe(true);
    fireEvent.change(screen.getByLabelText('Role'), { target: { value: 'SCRIBE' } });
    expect(join()).toBeNull();
    fireEvent.change(screen.getByLabelText('Role'), { target: { value: 'SHOW_SECRETARY' } });
    fireEvent.click(join()!);
    fireEvent.change(screen.getByLabelText('First name'), { target: { value: 'Jane' } });
    fireEvent.change(screen.getByLabelText('Last name'), { target: { value: 'Outside' } });
    fireEvent.change(screen.getByLabelText('Email'), { target: { value: 'jane@example.com' } });
    press('Create');
    await waitFor(() => expect(sent).toHaveLength(1));
    expect(sent[0].body).toMatchObject({ join_organization: false });
  });

  it('does not offer a guest the organization’s staff', () => {
    draw({ initial: { ...staff(), can_manage: false } });
    press('+ Add show staff');
    press('Create new');
    expect(screen.queryByRole('checkbox')).toBeNull();
  });

  it('has nothing to confirm for a secretary who has an account', async () => {
    mockFetch(
      { ok: true, body: { ...made, unconfirmed: false, email_sent: null, accept_url: null } },
      staff([jane]),
      [],
    );
    draw();
    fillAndCreate();
    await waitFor(() =>
      expect(screen.getByRole('status').textContent).toBe(
        'Jane Outside already has a GaitDesk account, and works this show now.',
      ),
    );
    expect(screen.queryByText(/^Not confirmed yet/)).toBeNull();
  });

  it('keeps the form open on a refusal, with what to do instead', async () => {
    mockFetch({ ok: false, body: { detail: 'Jane Outside already works this show.' } });
    draw();
    fillAndCreate();
    await waitFor(() => expect(screen.getByRole('alert').textContent).toBe('Jane Outside already works this show.'));
    expect(screen.getByLabelText<HTMLInputElement>('Email').value).toBe('jane@example.com');
  });
});

describe('somebody who has not confirmed their account', () => {
  it('is marked on whichever list they are on, and can be emailed again', async () => {
    mockFetch({ ok: true, body: made });
    const kim = { ...jane, user_id: 'u7', full_name: 'Kim Staff', email: 'kim@example.com' };
    const company = staff().company!;
    draw({
      initial: {
        ...staff([jane]),
        company: { ...company, members: [{ ...kim, added_at: null, is_me: false, is_owner: false }] },
      },
      pendingInvites: [waiting, { ...waiting, id: 'i2', email: kim.email, confirms_user_id: 'u7' }],
    });
    expect(screen.getAllByText(/^Not confirmed yet/)).toHaveLength(2);
    // Neither is an invite from before, which has nobody on the show.
    expect(screen.queryByText('Invited, not signed up yet')).toBeNull();
    const row = screen.getByText('Jane Outside').closest('li')!;
    fireEvent.click(within(row).getByRole('button', { name: 'Send the email again' }));
    await waitFor(() => expect(sent.map((s) => s.url)).toEqual(['/api/user-invites/confirm/u9']));
    expect(await within(row).findByText(/^We emailed jane@example.com/)).toBeTruthy();
  });

  it('is not somebody with a link from before accounts were made at once', () => {
    draw({ pendingInvites: [{ ...waiting, confirms_user_id: null }] });
    expect(screen.getByText('Invited, not signed up yet')).toBeTruthy();
    expect(screen.queryByText(/^Not confirmed yet/)).toBeNull();
  });
});
