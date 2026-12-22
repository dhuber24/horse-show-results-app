// Globals are imported rather than declared ambiently: see `safe-next.test.ts`.
import { beforeEach, describe, expect, it } from '@jest/globals';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import ProfileTabs from './ProfileTabs';
import { profilePaths } from './profile-subject';

// The global `jest`, whose mocks are hoisted above the imports: see
// `lib/show-companies.test.ts`.
declare const jest: typeof import('@jest/globals').jest;
jest.mock('next/navigation', () => ({
  useRouter: () => ({ push: () => {}, refresh: () => {} }),
}));

const USER = {
  first_name: 'Sam',
  last_name: 'Reed',
  full_name: 'Sam Reed',
  email: 'sam@example.com',
  role: 'EXHIBITOR',
  created_at: '2026-01-05T00:00:00Z',
};
const EXHIBITOR = {
  id: 'ex-1',
  date_of_birth: null,
  phone: null,
  address: null,
  city: null,
  state: null,
  zip: null,
  emergency_contact_name: null,
  emergency_contact_phone: null,
  parent_guardian_name: null,
  parent_guardian_phone: null,
};
const OWNED_HORSE = {
  id: 'h-1',
  name: 'Zippo Bar',
  sex: 'Mare',
  age: 7,
  breed_name: null,
  color_name: null,
  pattern_name: null,
  owner_exhibitor_id: 'ex-1',
  created_by_exhibitor_id: 'ex-1',
};

const calls: { url: string; method?: string; body?: string }[] = [];
beforeEach(() => {
  calls.length = 0;
  global.fetch = jest.fn(async (url: unknown, init?: unknown) => {
    const { method, body } = (init ?? {}) as { method?: string; body?: string };
    calls.push({ url: String(url), method, body });
    return { ok: true, status: 200, json: async () => [] } as unknown as Response;
  }) as unknown as typeof fetch;
});

function renderTabs(admin: boolean, initialTab: 'account' | 'horses' = 'account') {
  return render(
    <ProfileTabs
      user={USER}
      role="EXHIBITOR"
      exhibitor={EXHIBITOR}
      initialRegistrations={[]}
      initialDocuments={[]}
      initialHorses={[OWNED_HORSE]}
      trainerProfile={null}
      trainerDisciplines={[]}
      trainerHorses={[]}
      trainerAffiliations={[]}
      showHistory={[]}
      initialTab={initialTab}
      {...(admin
        ? {
            subject: { kind: 'admin' as const, userId: 'u-9', trainerId: null },
            credentials: <p>Admin reset panel</p>,
          }
        : {})}
    />,
  );
}

async function changeEmailAndSave() {
  const email = screen.getByDisplayValue('sam@example.com');
  await userEvent.clear(email);
  await userEvent.type(email, 'sam.reed@example.com');
}

describe('the person on their own profile', () => {
  it('saves to their own account and confirms their password to change the email', async () => {
    renderTabs(false);
    await changeEmailAndSave();
    expect(screen.getByPlaceholderText('Current password')).toBeTruthy();
    expect(screen.getByRole('heading', { name: 'Change Password' })).toBeTruthy();
  });

  it('opens horses on their own profile pages and may send transfers', () => {
    renderTabs(false, 'horses');
    expect(screen.getByRole('link', { name: 'Edit' }).getAttribute('href')).toBe('/profile/horses/h-1');
    expect(screen.getByRole('link', { name: 'Add a horse' }).getAttribute('href')).toBe('/profile/horses/new');
    expect(calls.some((c) => c.url.startsWith('/api/horse-access-requests'))).toBe(true);
    expect(calls.some((c) => c.url.startsWith('/api/horse-invites'))).toBe(true);
    expect(screen.getByRole('button', { name: /transfer/i })).toBeTruthy();
  });

  it('offers a horse to its new owner by email, never from a list of everybody', async () => {
    global.fetch = jest.fn(async (url: unknown, init?: unknown) => {
      const { method, body } = (init ?? {}) as { method?: string; body?: string };
      calls.push({ url: String(url), method, body });
      const sent = String(url) === '/api/horse-invites' && method === 'POST';
      const json = sent
        ? {
            invite: { id: 'i-1', kind: 'transfer', email: 'new.owner@example.com', state: 'open' },
            email_sent: true,
            invite_url: 'http://localhost/horse-invites/t',
          }
        : [];
      return { ok: true, status: sent ? 201 : 200, json: async () => json } as unknown as Response;
    }) as unknown as typeof fetch;
    renderTabs(false, 'horses');
    await userEvent.click(screen.getByRole('button', { name: 'Transfer ownership' }));
    await userEvent.type(screen.getByPlaceholderText('new.owner@example.com'), 'new.owner@example.com');
    await userEvent.click(screen.getByRole('button', { name: 'Send transfer' }));

    const post = calls.find((c) => c.url === '/api/horse-invites' && c.method === 'POST');
    expect(JSON.parse(post!.body!)).toMatchObject({ horse_id: 'h-1', kind: 'transfer', email: 'new.owner@example.com' });
    expect(calls.some((c) => c.url.includes('/exhibitors/names'))).toBe(false);
    expect(await screen.findByText(/We emailed the invite to new.owner@example.com/)).toBeTruthy();
  });

  it('lists a horse the server sends after an invite is accepted, without a reload', () => {
    const { rerender } = renderTabs(false, 'horses');
    expect(screen.queryByText('Doc Bar Gem')).toBeNull();
    const ridden = { ...OWNED_HORSE, id: 'h-2', name: 'Doc Bar Gem', owner_exhibitor_id: 'ex-7', created_by_exhibitor_id: null };
    rerender(
      <ProfileTabs
        user={USER}
        role="EXHIBITOR"
        exhibitor={EXHIBITOR}
        initialRegistrations={[]}
        initialDocuments={[]}
        initialHorses={[OWNED_HORSE, ridden]}
        trainerProfile={null}
        trainerDisciplines={[]}
        trainerHorses={[]}
        trainerAffiliations={[]}
        showHistory={[]}
        initialTab="horses"
      />,
    );
    expect(screen.getByText('Doc Bar Gem')).toBeTruthy();
  });
});

describe('a GaitDesk admin viewing the same person', () => {
  it('shows the same tabs the person sees', () => {
    renderTabs(true);
    for (const tab of ['Account', 'Memberships', 'My Horses', 'Show History']) {
      expect(screen.getByRole('button', { name: tab })).toBeTruthy();
    }
  });

  it('saves to that account, with no password asked for a new email', async () => {
    renderTabs(true);
    await changeEmailAndSave();
    expect(screen.queryByPlaceholderText('Current password')).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: 'Save Changes' }));
    const save = calls.find((c) => c.method === 'PATCH');
    expect(save?.url).toBe('/api/users/u-9');
    expect(JSON.parse(save!.body!)).not.toHaveProperty('current_password');
    expect(calls.some((c) => c.url === '/api/profile')).toBe(false);
  });

  it("puts the admin's reset panels where the person's password cards are", () => {
    renderTabs(true);
    expect(screen.getByText('Admin reset panel')).toBeTruthy();
    expect(screen.queryByRole('heading', { name: 'Change Password' })).toBeNull();
  });

  it("opens horses on the admin's pages for that person", () => {
    renderTabs(true, 'horses');
    expect(screen.getByRole('link', { name: 'Edit' }).getAttribute('href')).toBe('/admin/users/u-9/horses/h-1');
    expect(screen.getByRole('link', { name: 'Documents' }).getAttribute('href')).toBe(
      '/admin/users/u-9/horses/h-1?section=health',
    );
    expect(screen.getByRole('link', { name: 'Add a horse' }).getAttribute('href')).toBe('/admin/users/u-9/horses/new');
  });

  it("leaves the person's access requests and transfers alone", () => {
    renderTabs(true, 'horses');
    // Both are sent from the signed-in person's exhibitor: from here, the admin's.
    expect(calls.some((c) => c.url.startsWith('/api/horse-access-requests'))).toBe(false);
    expect(screen.queryByRole('button', { name: /transfer/i })).toBeNull();
  });
});

describe('profilePaths', () => {
  it("sends a trainer's saves to their record by id for an admin", () => {
    const paths = profilePaths({ kind: 'admin', userId: 'u-9', trainerId: 't-3' });
    expect(paths.trainerProfile).toBe('/api/trainers/t-3/profile');
    expect(paths.trainerRegistrations).toBe('/api/trainers/t-3/registrations');
    expect(paths.trainerHorse('h-1')).toBe('/api/trainers/t-3/horses/h-1');
  });

  it("keeps the person's own /me endpoints", () => {
    const paths = profilePaths({ kind: 'self' });
    expect(paths.account).toBe('/api/profile');
    expect(paths.trainerProfile).toBe('/api/trainers/me');
    expect(paths.trainerHorse('h-1')).toBe('/api/trainers/me/horses/h-1');
  });
});
