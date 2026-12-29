// Globals are imported rather than declared ambiently: see `safe-next.test.ts`.
import { beforeEach, describe, expect, it } from '@jest/globals';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { MyFeatures } from '@/lib/show-companies';
import type { ShowOrganization } from '@/lib/show-organizations';
import type { ShowBillImport } from '@/lib/showbill-import';
import Step1Client from './Step1Client';
import StartClient from './from-showbill/[importId]/StartClient';
import UploadClient from './from-showbill/UploadClient';

// The global `jest`, whose mocks are hoisted above the imports: see
// `lib/show-companies.test.ts`. `lib/backend-fetch` pulls in NextAuth, which
// Jest cannot load, and nothing here uses it.
declare const jest: typeof import('@jest/globals').jest;
const mockPush = jest.fn();
jest.mock('../../../../lib/backend-fetch', () => ({ API_URL: '', readJsonBody: async () => null }));
jest.mock('next/navigation', () => ({ useRouter: () => ({ refresh: jest.fn(), push: mockPush }) }));

/**
 * Which organization a new show is for (the owner's request, 2026-12-28): asked
 * first on New Show and on a show bill's two pages, of every organization the
 * office works for, and what is picked is what the show is created under.
 */

const organization = (id: string, name: string, more: Partial<ShowOrganization> = {}): ShowOrganization => ({
  id,
  name,
  personal: false,
  blocked_by: null,
  blocked_message: null,
  entry_deadline_days_before: null,
  self_entry_closes: null,
  self_entry_days_before: null,
  venue_ids: [],
  ...more,
});
const ALPHA = organization('alpha', 'Alpha Club', { entry_deadline_days_before: 14, self_entry_closes: 'office_only' });
const BRAVO = organization('bravo', 'Bravo Club');
const FREE = organization('free', 'Charlie Club', {
  blocked_by: 'free',
  blocked_message: 'Charlie Club is on GaitDesk Free, which lets you build your team but not set up a show yet.',
});
const OWES = organization('owes', 'Delta Club', {
  blocked_by: 'settle_up',
  blocked_message: 'Delta Club owes $160.00.',
});

const plan = (key: 'basic' | 'pro', label: string) => ({ key, label, rate_cents: 200, self_serve: true, includes: [] });
const MINE = {
  features: ['showbill_import'],
  companies: [ALPHA, BRAVO, FREE, OWES],
  catalog: [],
  upgrade_requests: [],
  plans: [plan('basic', 'GaitDesk Basic'), plan('pro', 'GaitDesk Pro')],
  can_set_up_shows: true,
} as unknown as MyFeatures;

const QUESTION = 'Which organization is this show for?';
const asked = () => screen.queryByRole('heading', { name: QUESTION });
const button = (name: string) => screen.getByRole('button', { name });
const picked = () => screen.queryAllByRole('button', { pressed: true }).map((b) => b.textContent);

const sent: { url: string; body: unknown }[] = [];
let answer: (url: string) => { ok: boolean; body: unknown };
beforeEach(() => {
  sent.length = 0;
  mockPush.mockReset();
  window.history.replaceState(null, '', '/admin/shows/new');
  answer = () => ({ ok: true, body: { id: 'new-show', show_id: 'new-show' } });
  global.fetch = jest.fn(async (url: unknown, init?: unknown) => {
    const { method, body } = (init ?? {}) as { method?: string; body?: unknown };
    if (method === 'POST') sent.push({ url: String(url), body: typeof body === 'string' ? JSON.parse(body) : body });
    const said = answer(String(url));
    return { ok: said.ok, status: said.ok ? 200 : 422, json: async () => said.body } as Response;
  }) as unknown as typeof fetch;
});

describe('New Show', () => {
  const draw = (organizations: ShowOrganization[], initialCompanyId = '') =>
    render(
      <Step1Client
        callerRole="SHOW_MANAGER"
        callerUserId="me"
        venues={[]}
        breedAssociations={[]}
        secretaries={[]}
        organizations={organizations}
        initialCompanyId={initialCompanyId}
        mine={MINE}
      />,
    );
  const nameBox = () => screen.queryByPlaceholderText(/Spring Classic/);
  const dates = () => Array.from(document.querySelectorAll<HTMLInputElement>('input[type="date"]'));
  const day = async (index: number, value: string) => {
    await userEvent.clear(dates()[index]);
    await userEvent.type(dates()[index], value);
  };

  it('asks first, of every organization, and shows nothing else until it is answered', async () => {
    draw([ALPHA, BRAVO, FREE]);
    expect(asked()).not.toBeNull();
    expect(
      within(screen.getByRole('group'))
        .getAllByRole('button')
        .map((b) => b.textContent),
    ).toEqual(['Alpha Club', 'Bravo Club', 'Charlie Club']);
    expect(picked()).toEqual([]);
    expect(nameBox()).toBeNull();
    expect(screen.queryByRole('link', { name: /show bill/i })).toBeNull();

    await userEvent.click(button('Bravo Club'));
    expect(picked()).toEqual(['Bravo Club']);
    expect(nameBox()).not.toBeNull();
    // A refresh has it, and so does the show bill page.
    expect(window.location.search).toBe('?company=bravo');
    expect(screen.getByRole('link', { name: /show bill/i }).getAttribute('href')).toBe(
      '/admin/shows/new/from-showbill?company=bravo',
    );
  });

  it("fills in the organization's settings, keeps what is typed, and creates the show for it", async () => {
    draw([ALPHA, BRAVO], 'alpha');
    await userEvent.type(nameBox()!, 'Spring Show');
    await day(0, '2027-06-11');
    await day(1, '2027-06-13');
    expect(dates()[2].value).toBe('2027-05-28');
    expect(screen.getByRole<HTMLInputElement>('radio', { name: /Never/ }).checked).toBe(true);
    expect(screen.getByText(/Filled in from Alpha Club’s Show Settings/)).not.toBeNull();

    // Bravo has no settings: Alpha's answers go, and the rest stays.
    await userEvent.click(button('Bravo Club'));
    expect(nameBox()).toHaveProperty('value', 'Spring Show');
    expect(dates()[2].value).toBe('');
    expect(screen.queryByText(/Filled in from/)).toBeNull();

    await userEvent.click(button('Alpha Club'));
    await userEvent.click(button('Create show & continue →'));
    await waitFor(() => expect(sent).toHaveLength(1));
    expect(sent[0]).toMatchObject({
      url: '/api/shows',
      body: {
        name: 'Spring Show',
        company_id: 'alpha',
        entry_deadline: '2027-05-28',
        self_entry_closes: 'office_only',
      },
    });
  });

  it('shows one on GaitDesk Free its plans, and one that owes for a show what it owes', async () => {
    draw([ALPHA, FREE, OWES], 'free');
    expect(screen.getByText(FREE.blocked_message!)).not.toBeNull();
    expect(button('Choose Basic')).not.toBeNull();
    expect(nameBox()).toBeNull();

    await userEvent.click(button('Delta Club'));
    expect(screen.queryByRole('button', { name: 'Choose Basic' })).toBeNull();
    expect(screen.getByText(OWES.blocked_message!)).not.toBeNull();
    expect(screen.getByRole('link', { name: 'Settle up on My Organizations' }).getAttribute('href')).toBe(
      '/admin/my-company?tab=subscription&company=owes',
    );
    expect(nameBox()).toBeNull();

    await userEvent.click(button('Alpha Club'));
    expect(nameBox()).not.toBeNull();
  });

  it('tells somebody in one organization which it is, and says nothing of an own one', () => {
    const { unmount } = draw([ALPHA], 'alpha');
    expect(asked()).toBeNull();
    expect(document.body.textContent).toContain('This show is for Alpha Club.');
    expect(nameBox()).not.toBeNull();
    unmount();

    draw([organization('own', 'Pat Lee', { personal: true, entry_deadline_days_before: 14 })], 'own');
    expect(asked()).toBeNull();
    expect(document.body.textContent).not.toContain('This show is for');
    expect(nameBox()).not.toBeNull();
  });

  it('is a box to type in for a GaitDesk admin, who is offered every organization', async () => {
    const all = Array.from({ length: 13 }, (_, i) => organization(`o${i}`, `Club ${String.fromCharCode(65 + i)}`));
    draw(all);
    expect(screen.queryByRole('group', { name: 'Which organization' })).toBeNull();
    await userEvent.type(screen.getByRole('combobox', { name: 'Which organization' }), 'club f');
    await userEvent.click(screen.getByRole('option', { name: 'Club F' }));
    expect(nameBox()).not.toBeNull();
    expect(window.location.search).toBe('?company=o5');
  });
});

describe('uploading a show bill', () => {
  const draw = (organizations: ShowOrganization[], initialCompanyId = '') =>
    render(
      <UploadClient
        recent={[]}
        canUpload
        organizations={organizations}
        initialCompanyId={initialCompanyId}
        mine={MINE}
      />,
    );
  const chooser = () => screen.queryByLabelText(/Choose your show bill/);
  const choose = () => userEvent.upload(chooser()!, new File(['%PDF-1.4'], 'bill.pdf', { type: 'application/pdf' }));
  const read = () => userEvent.click(button('Read this show bill'));

  it('waits for the organization, and for one that can set up a show', async () => {
    draw([ALPHA, FREE]);
    expect(asked()).not.toBeNull();
    expect(chooser()).toBeNull();
    await userEvent.click(button('Charlie Club'));
    expect(chooser()).toBeNull();
    expect(button('Choose Basic')).not.toBeNull();
    await userEvent.click(button('Alpha Club'));
    expect(chooser()).not.toBeNull();
    expect(window.location.search).toBe('?company=alpha');
  });

  it("warns that it overrides the organization's settings, and sends nothing until Proceed", async () => {
    draw([ALPHA, BRAVO], 'bravo');
    await choose();
    await read();
    const dialog = screen.getByRole('dialog');
    expect(dialog.textContent).toBe(
      "Uploading a show bill will override your organization's global settings for this show.CancelProceed",
    );

    await userEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    await read();
    await userEvent.keyboard('{Escape}');
    expect(screen.queryByRole('dialog')).toBeNull();
    // Cancelled, nothing is sent and the file is still there to read.
    expect(sent).toHaveLength(0);
    expect(screen.getByText('bill.pdf')).not.toBeNull();

    await read();
    await userEvent.click(button('Proceed'));
    await waitFor(() => expect(mockPush).toHaveBeenCalledWith('/admin/shows/new/from-showbill/new-show'));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(sent.map((s) => s.url)).toEqual(['/api/show-bill-imports']);
    const form = sent[0].body as FormData;
    expect((form.get('file') as File).name).toBe('bill.pdf');
    expect(form.get('company_id')).toBe('bravo');
  });

  it('is not held up when the organizations could not be read', async () => {
    draw([]);
    expect(asked()).toBeNull();
    await choose();
    await read();
    await userEvent.click(button('Proceed'));
    await waitFor(() => expect(sent).toHaveLength(1));
    expect((sent[0].body as FormData).has('company_id')).toBe(false);
  });
});

describe("a show bill's confirm page", () => {
  const imported = (company_id: string | null): ShowBillImport => ({
    id: 'imp',
    status: 'succeeded',
    message: null,
    original_filename: 'bill.pdf',
    created_at: null,
    completed_at: null,
    show_id: null,
    company_id,
    extracted: {
      show: { name: 'Fall Show', start_date: '2027-09-10', end_date: '2027-09-12', venue_name: null },
      judges: [],
      clubs: [],
      class_rates: [],
      classes: [],
      fees: [],
    } as unknown as ShowBillImport['extracted'],
    resolved: { breed_association_id: null, venue_id: null, judges: [], clubs: [], classes: [] },
    drafted: null,
  });
  const draw = async (company_id: string | null, organizations = [ALPHA, BRAVO, FREE]) => {
    const upload = imported(company_id);
    answer = (url) => ({ ok: true, body: url.endsWith('/create-show') ? { show_id: 'new-show' } : upload });
    render(
      <StartClient
        importId="imp"
        breedAssociations={[]}
        judgeDirectory={[]}
        venueDirectory={[]}
        associations={[]}
        canAddVenue
        choice={{ organizations, default_id: null }}
        mine={MINE}
      />,
    );
    await screen.findByText('What Create will set up');
  };
  const create = () => userEvent.click(button('Create draft show and start setup →'));
  beforeEach(() => {
    window.scrollTo = jest.fn() as unknown as typeof window.scrollTo;
  });

  it('starts on the organization the bill was uploaded for, and may be changed', async () => {
    await draw('bravo');
    expect(picked()).toEqual(['Bravo Club']);
    await create();
    await waitFor(() => expect(mockPush).toHaveBeenCalledWith('/admin/shows/new-show/edit'));
    expect(sent[0]).toMatchObject({ url: '/api/show-bill-imports/imp/create-show', body: { company_id: 'bravo' } });
  });

  it('creates the show for the one picked here instead', async () => {
    await draw('bravo');
    await userEvent.click(button('Alpha Club'));
    await create();
    await waitFor(() => expect(sent).toHaveLength(1));
    expect(sent[0].body).toMatchObject({ company_id: 'alpha' });
  });

  it('asks where the upload has none, and creates nothing until it is told', async () => {
    await draw(null);
    expect(picked()).toEqual([]);
    await create();
    expect(screen.getByText('Say which organization this show is for.')).not.toBeNull();

    await userEvent.click(button('Charlie Club'));
    expect(button('Choose Basic')).not.toBeNull();
    await create();
    expect(screen.getByRole('alert').textContent).toContain(FREE.blocked_message);
    expect(sent).toHaveLength(0);
  });
});
