// Globals are imported rather than declared ambiently: see `safe-next.test.ts`.
import { beforeEach, describe, expect, it } from '@jest/globals';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { AssociationOption } from '@/components/AssociationSelect';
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
 * office works for, and what is picked is what the show is created under. The
 * breed associations and clubs start as that organization's answers (2026-12-29).
 */

const organization = (id: string, name: string, more: Partial<ShowOrganization> = {}): ShowOrganization => ({
  id,
  name,
  personal: false,
  blocked_by: null,
  blocked_message: null,
  features: ['showbill_import'],
  entry_deadline_days_before: null,
  self_entry_closes: null,
  self_entry_days_before: null,
  venue_ids: [],
  ...more,
});
const ALPHA = organization('alpha', 'Alpha Club', { entry_deadline_days_before: 14, self_entry_closes: 'office_only' });
const BRAVO = organization('bravo', 'Bravo Club');
// On Basic: it sets up shows, and doesn't read show bills.
const BASIC = organization('basic', 'Echo Club', { features: [] });
const FREE = organization('free', 'Charlie Club', {
  features: [],
  blocked_by: 'free',
  blocked_message: 'Charlie Club is on GaitDesk Free, which lets you build your team but not set up a show yet.',
});
const OWES = organization('owes', 'Delta Club', {
  blocked_by: 'settle_up',
  blocked_message: 'Delta Club owes $160.00.',
});

const association = (code: string, association_type: AssociationOption['association_type']): AssociationOption => ({
  id: `a-${code.toLowerCase()}`,
  code,
  name: `${code} in full`,
  association_type,
});
const ASSOCIATIONS = [
  association('APHA', 'breed'),
  association('AQHA', 'breed'),
  association('NRHA', 'club'),
  association('NSBA', 'club'),
];
const box = (code: string) => screen.getByRole<HTMLInputElement>('checkbox', { name: `${code} — ${code} in full` });
const checked = () => ASSOCIATIONS.map((a) => a.code).filter((code) => box(code).checked);
// It puts on both breeds' shows, and some a club sanctions.
const BOTH = organization('both', 'Paint & Quarter Club', { association_ids: ['a-aqha', 'a-apha', 'a-nsba'] });
const QUARTER = organization('quarter', 'Quarter Club', { association_ids: ['a-aqha'] });

const plan = (key: 'basic' | 'pro', label: string) => ({ key, label, rate_cents: 200, self_serve: true, includes: [] });
const MINE = {
  // What the organizations have between them, Alpha's and Bravo's included.
  features: ['showbill_import'],
  companies: [ALPHA, BRAVO, BASIC, FREE, OWES],
  catalog: [{ key: 'showbill_import', label: 'AI automated show setup', plan: 'GaitDesk Pro' }],
  upgrade_requests: [],
  plans: [plan('basic', 'GaitDesk Basic'), plan('pro', 'GaitDesk Pro')],
  can_set_up_shows: true,
} as unknown as MyFeatures;

const NOT_DEFAULT = (code: string) => `The ${code} is not selected as your organization’s default.`;
const QUESTION = 'Which organization is this show for?';
const asked = () => screen.queryByRole('heading', { name: QUESTION });
const button = (name: string) => screen.getByRole('button', { name });
const picked = () => screen.queryAllByRole('button', { pressed: true }).map((b) => b.textContent);
const link = (name: RegExp) => screen.queryByRole('link', { name })?.getAttribute('href');

const sent: { url: string; body: unknown }[] = [];
let answer: (url: string, body?: unknown) => { ok: boolean; body: unknown };
beforeEach(() => {
  sent.length = 0;
  mockPush.mockReset();
  window.history.replaceState(null, '', '/admin/shows/new');
  answer = () => ({ ok: true, body: { id: 'new-show', show_id: 'new-show' } });
  global.fetch = jest.fn(async (url: unknown, init?: unknown) => {
    const { method, body: raw } = (init ?? {}) as { method?: string; body?: unknown };
    const body = typeof raw === 'string' ? JSON.parse(raw) : raw;
    // Asking whose each class on a bill would be saves nothing.
    if (method === 'POST' && !String(url).endsWith('/classes')) sent.push({ url: String(url), body });
    const said = answer(String(url), body);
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
        associations={ASSOCIATIONS}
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

  it('offers the show bill upload by the plan of the organization picked, not of the others', async () => {
    draw([ALPHA, BASIC], 'basic');
    expect(link(/Upload show bill/)).toBeUndefined();
    expect(document.body.textContent).toContain("Echo Club isn't on GaitDesk Pro yet.");
    expect(link(/Upgrade/)).toBe('/admin/my-company?tab=subscription&company=basic');
    // The rest of the step is there: Basic sets a show up by hand.
    expect(nameBox()).not.toBeNull();

    await userEvent.click(button('Alpha Club'));
    expect(link(/Upload show bill/)).toBe('/admin/shows/new/from-showbill?company=alpha');
    expect(link(/Upgrade/)).toBeUndefined();
  });

  const fillIn = async () => {
    await userEvent.type(nameBox()!, 'Spring Show');
    await day(0, '2027-06-11');
    await day(1, '2027-06-13');
    await day(2, '2027-06-01');
    await userEvent.click(screen.getByRole('radio', { name: /Never/ }));
  };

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

  it('starts with every breed association and club its organization puts on shows for', async () => {
    draw([BOTH, QUARTER], 'both');
    expect(checked()).toEqual(['APHA', 'AQHA', 'NSBA']);
    expect(document.body.textContent).toContain('Filled in from Paint & Quarter Club’s answer on My Organizations');
    expect(document.body.textContent).toContain(
      'What NSBA charges, and the classes it approves, are set on the Club Fees & Classes step',
    );

    // Another organization's own, until the office has changed one.
    await userEvent.click(button('Quarter Club'));
    expect(checked()).toEqual(['AQHA']);

    await userEvent.type(nameBox()!, 'Two Breed Show');
    await day(0, '2027-06-11');
    await day(1, '2027-06-13');
    await day(2, '2027-06-01');
    await userEvent.click(screen.getByRole('radio', { name: /Never/ }));
    await userEvent.click(button('Paint & Quarter Club'));
    await userEvent.click(button('Create show & continue →'));
    await waitFor(() => expect(sent).toHaveLength(1));
    expect(sent[0]).toMatchObject({
      url: '/api/shows',
      body: {
        company_id: 'both',
        breed_associations: [{ association_id: 'a-apha' }, { association_id: 'a-aqha' }],
        club_ids: ['a-nsba'],
      },
    });
  });

  it('keeps what the office checks for this show, whichever organization is picked after', async () => {
    draw([BOTH, QUARTER], 'both');
    await userEvent.click(box('AQHA'));
    await userEvent.click(box('NRHA'));
    expect(checked()).toEqual(['APHA', 'NRHA', 'NSBA']);
    expect(document.body.textContent).not.toContain('Filled in from Paint & Quarter Club’s answer');
    // Each that is not the organization's own is asked about.
    expect(screen.getByText(NOT_DEFAULT('NRHA'))).toBeTruthy();
    expect(screen.getByText(/^The AQHA is your organization’s default, and is not selected/)).toBeTruthy();
    await userEvent.click(button('Quarter Club'));
    expect(checked()).toEqual(['APHA', 'NRHA', 'NSBA']);
    for (const code of ['APHA', 'NRHA', 'NSBA']) expect(screen.getByText(NOT_DEFAULT(code))).toBeTruthy();
  });

  it('makes no show until one that is not a default is confirmed or cancelled', async () => {
    draw([QUARTER], 'quarter');
    await fillIn();
    await userEvent.click(box('APHA'));
    await userEvent.click(button('Create show & continue →'));
    expect(screen.getByRole('alert').textContent).toMatch(/confirm APHA or cancel it/);
    expect(sent).toHaveLength(0);

    await userEvent.click(button('Confirm and proceed'));
    expect(screen.queryByRole('button', { name: 'Confirm and proceed' })).toBeNull();
    // Answered, so what stopped it is no longer said.
    expect(screen.queryByRole('alert')).toBeNull();
    await userEvent.click(button('Create show & continue →'));
    await waitFor(() => expect(sent).toHaveLength(1));
    expect(sent[0].body).toMatchObject({
      breed_associations: [{ association_id: 'a-apha' }, { association_id: 'a-aqha' }],
    });
  });

  it('goes on to Judges, Step 2', async () => {
    draw([QUARTER], 'quarter');
    await fillIn();
    await userEvent.click(button('Create show & continue →'));
    await waitFor(() => expect(mockPush).toHaveBeenCalledWith('/admin/shows/new-show/setup/judges'));
  });

  describe('its show secretaries', () => {
    const PAT = { id: 'pat', full_name: 'Pat Sample', email: 'pat@example.com' };
    const STAFFED = organization('staffed', 'Staffed Club', { association_ids: ['a-aqha'], secretaries: [PAT] });
    const fields = async (values: Record<string, string>) => {
      for (const [label, value] of Object.entries(values)) await userEvent.type(screen.getByLabelText(label), value);
    };
    const KIM = { 'First name': 'Kim', 'Last name': 'New', Email: 'kim@example.com' };
    const added = {
      user_id: 'kim',
      added_name: 'Kim New',
      email: 'kim@example.com',
      role: 'SHOW_SECRETARY',
      joined: 'Staffed Club',
      unconfirmed: true,
      email_sent: true,
      accept_url: 'https://example.com/invite/abc',
    };
    const onAdding = (body: unknown, ok = true) => {
      answer = (url) => (url === '/api/user-invites' ? { ok, body } : { ok: true, body: { id: 'new-show' } });
    };

    it('are on the show without being picked', async () => {
      draw([STAFFED], 'staffed');
      expect(screen.getByText(/^Staffed Club’s show secretaries work every show it runs/)).toBeTruthy();
      expect(screen.getByText('Pat Sample')).toBeTruthy();
      await fillIn();
      await userEvent.click(button('Create show & continue →'));
      await waitFor(() => expect(mockPush).toHaveBeenCalled());
      // On its organization's staff, so there is nothing to assign.
      expect(sent.map((s) => s.url)).toEqual(['/api/shows']);
    });

    it('can have somebody new beside them, who is emailed to confirm', async () => {
      onAdding(added);
      draw([STAFFED], 'staffed');
      await fillIn();
      await userEvent.click(button('+ Add another show secretary'));
      expect(screen.queryByLabelText(/password/i)).toBeNull();
      await fields(KIM);
      await userEvent.click(button('Create show & continue →'));
      await waitFor(() => expect(mockPush).toHaveBeenCalledWith('/admin/shows/new-show/setup/judges'));
      expect(sent[1]).toEqual({
        url: '/api/user-invites',
        body: {
          first_name: 'Kim',
          last_name: 'New',
          email: 'kim@example.com',
          role: 'SHOW_SECRETARY',
          show_id: 'new-show',
          join_organization: true,
        },
      });
    });

    it('hands over the link before going on when the email did not go', async () => {
      onAdding({ ...added, email_sent: null });
      draw([STAFFED], 'staffed');
      await fillIn();
      await userEvent.click(button('+ Add another show secretary'));
      await fields(KIM);
      await userEvent.click(button('Create show & continue →'));
      expect((await screen.findByLabelText<HTMLInputElement>('Link to confirm the account')).value).toBe(
        added.accept_url,
      );
      expect(mockPush).not.toHaveBeenCalled();
      await userEvent.click(button('Continue to Judges →'));
      expect(mockPush).toHaveBeenCalledWith('/admin/shows/new-show/setup/judges');
    });

    it('says the show is made when one could not be added, and makes no second show', async () => {
      onAdding({ detail: 'That email has a GaitDesk account, but not a show manager’s or secretary’s.' }, false);
      draw([STAFFED], 'staffed');
      await fillIn();
      await userEvent.click(button('+ Add another show secretary'));
      await fields(KIM);
      await userEvent.click(button('Create show & continue →'));
      expect((await screen.findByRole('alert')).textContent).toContain('not a show manager’s');
      expect(screen.getByRole('heading', { name: 'Spring Show is created' })).toBeTruthy();
      expect(screen.queryByRole('button', { name: 'Create show & continue →' })).toBeNull();
      await userEvent.click(button('Add them on Basics & Staff'));
      expect(mockPush).toHaveBeenCalledWith('/admin/shows/new-show/edit');
    });

    it('needs a whole name and address before the show is made, or none of it', async () => {
      draw([STAFFED], 'staffed');
      await fillIn();
      await userEvent.click(button('+ Add another show secretary'));
      await fields({ 'First name': 'Kim' });
      await userEvent.click(button('Create show & continue →'));
      expect(screen.getByRole('alert').textContent).toBe('Type their first and last name.');
      expect(sent).toHaveLength(0);
      await userEvent.clear(screen.getByLabelText('First name'));
      await userEvent.click(button('Create show & continue →'));
      await waitFor(() => expect(sent.map((s) => s.url)).toEqual(['/api/shows']));
    });
  });

  it('asks whether the show takes cards, starting as its organization does', async () => {
    const takes = organization('takes', 'Card Club', { association_ids: ['a-aqha'], online_payments_on: true });
    draw([takes], 'takes');
    expect(screen.getByRole<HTMLInputElement>('radio', { name: 'Use Card Club’s payment settings' }).checked).toBe(
      true,
    );
    expect(screen.getByRole('link', { name: /opens a new window/ }).getAttribute('href')).toBe(
      '/admin/my-company?tab=payments&company=takes',
    );
    await fillIn();
    await userEvent.click(screen.getByRole('radio', { name: 'No credit cards accepted at this show' }));
    expect(screen.getByText('Different from your organization’s default settings: exhibitors can pay online.')).toBeTruthy();
    await userEvent.click(button('Create show & continue →'));
    await waitFor(() => expect(sent).toHaveLength(1));
    expect(sent[0].body).toMatchObject({ online_payments: 'off' });
  });

  it('says why nothing is checked for an organization that has not said what shows it puts on', () => {
    draw([{ ...BRAVO, association_ids: [] }], 'bravo');
    expect(checked()).toEqual([]);
    expect(document.body.textContent).toContain(
      'Bravo Club hasn’t said on My Organizations what shows it puts on, so nothing is filled in here.',
    );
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

  it('takes no bill for an organization on Basic, whatever the others are on', async () => {
    draw([ALPHA, BASIC], 'basic');
    expect(chooser()).toBeNull();
    expect(document.body.textContent).toContain("Echo Club isn't on GaitDesk Pro yet.");
    expect(document.body.textContent).not.toContain("Alpha Club isn't");
    expect(link(/Upgrade to GaitDesk Pro/)).toBe('/admin/my-company?tab=subscription&company=basic');
    expect(link(/step by step/)).toBe('/admin/shows/new?company=basic');

    await userEvent.click(button('Alpha Club'));
    expect(chooser()).not.toBeNull();
    expect(link(/Upgrade/)).toBeUndefined();
  });

  it("calls somebody's own organization their account", () => {
    render(
      <UploadClient
        recent={[]}
        canUpload
        organizations={[organization('own', 'Pat Lee', { personal: true, features: [] }), ALPHA]}
        initialCompanyId="own"
        mine={{ ...MINE, companies: [{ id: 'own', name: 'Pat Lee', personal: true }, ALPHA] }}
      />,
    );
    expect(document.body.textContent).toContain("Your account isn't on GaitDesk Pro yet.");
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
  const imported = (
    company_id: string | null,
    breed: string | null = null,
    breedIds: string[] = [],
  ): ShowBillImport => ({
    id: 'imp',
    status: 'succeeded',
    message: null,
    original_filename: 'bill.pdf',
    created_at: null,
    completed_at: null,
    show_id: null,
    company_id,
    extracted: {
      show: {
        name: 'Fall Show',
        start_date: '2027-09-10',
        end_date: '2027-09-12',
        venue_name: null,
        breed_association: breed,
      },
      judges: [],
      clubs: [],
      class_rates: [],
      classes: [{ date: '2027-09-10', number: '1', name: 'Trail', association_class_code: null }],
      fees: [],
    } as unknown as ShowBillImport['extracted'],
    resolved: {
      breed_association_id: breedIds[0] ?? null,
      breed_association_ids: breedIds,
      venue_id: null,
      judges: [],
      clubs: [],
      classes: [],
      class_codes: {
        'a-apha': [{ code: 'TRL1', name: 'Trail', division: 'Open' }],
        'a-aqha': [{ code: '4400', name: 'Trail', division: 'Open' }],
      },
    },
    drafted: null,
  });
  const draw = async (
    company_id: string | null,
    organizations = [ALPHA, BRAVO, FREE],
    ...bill: [breed?: string | null, breedIds?: string[]]
  ) => {
    const upload = imported(company_id, ...bill);
    // The bill's one class: a class of each breed association checked, or an open one.
    const lines = ({ breed_association_ids: ids }: { breed_association_ids: string[] }) => [
      {
        classes: ids.length
          ? ids.map((id) => ({ association_id: id, code: upload.resolved!.class_codes![id][0]!.code }))
          : [{ association_id: null, code: null }],
        why: 'On their lists',
      },
    ];
    answer = (url, body) => ({
      ok: true,
      body: url.endsWith('/create-show')
        ? { show_id: 'new-show' }
        : url.endsWith('/classes')
          ? lines(body as { breed_association_ids: string[] })
          : upload,
    });
    render(
      <StartClient
        importId="imp"
        judgeDirectory={[]}
        venueDirectory={[]}
        associations={ASSOCIATIONS}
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

  it('checks every breed association the bill names, whatever its organization puts on', async () => {
    await draw('quarter', [QUARTER], 'APHA', ['a-apha', 'a-aqha']);
    expect(checked()).toEqual(['APHA', 'AQHA']);
    expect(document.body.textContent).toContain('The bill names APHA and AQHA.');
    // Not what the organization puts on, which is said and not asked: the bill wins.
    expect(screen.getByText(`From the show bill. ${NOT_DEFAULT('APHA')}`)).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Confirm and proceed' })).toBeNull();
    // Whose the bill's class is, worked out for the ones checked.
    expect(await screen.findByText('2 classes from the 1 on the bill: APHA 1, AQHA 1')).toBeTruthy();

    await userEvent.click(box('APHA'));
    expect(await screen.findByText('AQHA 1')).toBeTruthy();
    expect(document.body.textContent).not.toContain(NOT_DEFAULT('APHA'));
    // One the bill does not name is asked about here too.
    await userEvent.click(box('NSBA'));
    await create();
    expect(sent).toHaveLength(0);
    await userEvent.click(button('Confirm and proceed'));
    await create();
    await waitFor(() => expect(sent).toHaveLength(1));
    expect(sent[0].body).toMatchObject({ breed_association_ids: ['a-aqha'], club_ids: ['a-nsba'], classes: {} });
  });

  it("checks the organization's own where the bill does not say, and none where it says Open", async () => {
    await draw('both', [BOTH, QUARTER]);
    expect(checked()).toEqual(['APHA', 'AQHA', 'NSBA']);
    await userEvent.click(button('Quarter Club'));
    expect(checked()).toEqual(['AQHA']);
    await create();
    await waitFor(() => expect(sent).toHaveLength(1));
    expect(sent[0].body).toMatchObject({ breed_association_ids: ['a-aqha'], club_ids: [] });
  });

  it('checks none for a bill that says it is an Open show', async () => {
    await draw('both', [BOTH], 'OPEN');
    expect(checked()).toEqual([]);
    expect(document.body.textContent).toContain('The bill says it is an Open show.');
    await create();
    await waitFor(() => expect(sent).toHaveLength(1));
    expect(sent[0].body).toMatchObject({ breed_association_ids: [], club_ids: [] });
  });

  it('makes no show for one on Basic, uploaded for it or picked here', async () => {
    await draw('alpha', [ALPHA, BASIC]);
    expect(link(/Upgrade/)).toBeUndefined();
    await userEvent.click(button('Echo Club'));
    expect(link(/Upgrade to GaitDesk Pro/)).toBe('/admin/my-company?tab=subscription&company=basic');
    await create();
    expect(screen.getByRole('alert').textContent).toContain("Echo Club isn't on GaitDesk Pro yet.");
    expect(sent).toHaveLength(0);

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
