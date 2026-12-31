// Globals are imported rather than declared ambiently: see `safe-next.test.ts`.
import { beforeEach, describe, expect, it } from '@jest/globals';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ComponentProps } from 'react';
import type { AssociationOption } from '@/components/AssociationSelect';
import { organization } from '@/lib/organization-settings.sample';
import type { ShowClub } from '@/lib/show-clubs';
import EditShowForm from './EditShowForm';

// The global `jest`, whose mocks are hoisted above the imports: see
// `lib/show-companies.test.ts`.
declare const jest: typeof import('@jest/globals').jest;
jest.mock('next/navigation', () => ({ useRouter: () => ({ refresh: jest.fn(), push: jest.fn() }) }));

/** The breed associations and clubs on a show's own Step 1 (the owner's request,
 *  2026-12-29): as many as apply, each breed association with its own number. */

const association = (code: string, association_type: AssociationOption['association_type']): AssociationOption => ({
  id: `a-${code.toLowerCase()}`,
  code,
  name: `${code} in full`,
  association_type,
});
const OPTIONS = [
  association('APHA', 'breed'),
  association('AQHA', 'breed'),
  association('NRHA', 'club'),
  association('NSBA', 'club'),
];
const breed = (code: string, show_number: string | null = null, region: string | null = null) => ({
  association_id: `a-${code.toLowerCase()}`,
  code,
  name: `${code} in full`,
  show_number,
  region,
});
const onShow = (code: string) => ({ association_id: `a-${code.toLowerCase()}`, code, name: `${code} in full` });
const club = (code: string, over: Partial<ShowClub> = {}): ShowClub => ({
  ...onShow(code),
  fee_amount_cents: 0,
  fee_unit: 'per_entry',
  class_ids: [],
  ...over,
});

type Props = ComponentProps<typeof EditShowForm>;
const SHOW: Props['show'] = {
  id: 's1',
  name: 'Spring Show',
  venue: null,
  venue_id: null,
  start_date: '2027-06-11',
  end_date: '2027-06-13',
  entry_deadline: '2027-06-01',
  self_entry_closes: 'office_only',
  breed_associations: [],
  sanctioning: [],
  show_number: null,
  region: null,
};
const draw = (show: Partial<Props['show']>, more: Partial<Props> = {}) =>
  render(
    <EditShowForm
      show={{ ...SHOW, ...show }}
      venues={[]}
      associations={OPTIONS}
      clubs={[]}
      officeNotes={null}
      {...more}
    />,
  );
const box = (code: string) => screen.getByRole<HTMLInputElement>('checkbox', { name: `${code} — ${code} in full` });
const field = (label: string) => screen.queryByLabelText<HTMLInputElement>(label);
const save = () => userEvent.click(screen.getByRole('button', { name: /^Save/ }));

const sent: Record<string, unknown>[] = [];
beforeEach(() => {
  sent.length = 0;
  global.fetch = jest.fn(async (_url: unknown, init?: unknown) => {
    sent.push(JSON.parse((init as { body: string }).body));
    return { ok: true, status: 200, json: async () => ({}) } as Response;
  }) as unknown as typeof fetch;
});

describe("a show's breed associations and clubs", () => {
  it('has the ones the show runs under checked, each breed association with its own number', () => {
    draw({ breed_associations: [breed('APHA', '1234', '5'), breed('AQHA')], sanctioning: [onShow('NSBA')] });
    expect(['APHA', 'AQHA', 'NRHA', 'NSBA'].filter((code) => box(code).checked)).toEqual(['APHA', 'AQHA', 'NSBA']);
    expect(field('APHA show number')!.value).toBe('1234');
    expect(field('APHA region or zone')!.value).toBe('5');
    expect(field('AQHA show number')!.value).toBe('');
    expect(field('Show number')).toBeNull();
  });

  it('puts the show under a second one, and saves the number of each', async () => {
    draw({ breed_associations: [breed('APHA', '1234', '5')] });
    await userEvent.click(box('AQHA'));
    await userEvent.type(field('AQHA show number')!, ' 5678 ');
    await userEvent.click(box('NRHA'));
    await save();
    await waitFor(() => expect(sent).toHaveLength(1));
    expect(sent[0]).toMatchObject({
      breed_associations: [
        { association_id: 'a-apha', show_number: '1234', region: '5' },
        { association_id: 'a-aqha', show_number: '5678', region: null },
      ],
      club_ids: ['a-nrha'],
    });
    // One with associations has no number of its own to send.
    expect(sent[0]).not.toHaveProperty('show_number');
  });

  it("gives an Open show's number to the association it is put under, and back when that is unchecked", async () => {
    draw({ show_number: '77', region: 'North' });
    expect(field('Show number')!.value).toBe('77');
    await userEvent.click(box('APHA'));
    expect(field('APHA show number')!.value).toBe('77');
    expect(field('APHA region or zone')!.value).toBe('North');
    await userEvent.click(box('APHA'));
    expect(field('Show number')!.value).toBe('77');

    await userEvent.type(field('Show number')!, '8');
    await save();
    await waitFor(() => expect(sent).toHaveLength(1));
    expect(sent[0]).toMatchObject({ breed_associations: [], show_number: '778', region: 'North', club_ids: [] });
  });

  it('says what goes with a club before it is saved, while it can still be checked again', async () => {
    draw(
      { sanctioning: [onShow('NRHA'), onShow('NSBA')] },
      { clubs: [club('NRHA'), club('NSBA', { fee_amount_cents: 300, class_ids: ['c1', 'c2'] })] },
    );
    // Nothing hangs on NRHA yet.
    await userEvent.click(box('NRHA'));
    expect(screen.queryByRole('status')).toBeNull();
    await userEvent.click(box('NSBA'));
    expect(screen.getByRole('status').textContent).toBe(
      'NSBA approves 2 classes at this show and charges $3.00 per class. Saving without it takes both off the show.',
    );
    await userEvent.click(box('NSBA'));
    expect(screen.queryByRole('status')).toBeNull();
  });

  it("warns all the same where what the clubs charge and approve couldn't be read", async () => {
    draw({ sanctioning: [onShow('NSBA')] }, { clubs: null });
    await userEvent.click(box('NSBA'));
    expect(screen.getByRole('status').textContent).toBe(
      'Saving without NSBA takes its fee and its approval of classes off the show.',
    );
  });

  it('keeps one the show has that is not offered any more', async () => {
    draw({ breed_associations: [breed('PtHA', '9')], sanctioning: [onShow('WSCA')] });
    expect(box('PtHA').checked).toBe(true);
    expect(box('WSCA').checked).toBe(true);
    await userEvent.click(box('AQHA'));
    await save();
    await waitFor(() => expect(sent).toHaveLength(1));
    expect(sent[0]).toMatchObject({
      breed_associations: [{ association_id: 'a-aqha' }, { association_id: 'a-ptha', show_number: '9' }],
      club_ids: ['a-wsca'],
    });
  });

  it("leaves them alone, and says so, where they couldn't be loaded", async () => {
    draw({ breed_associations: [breed('APHA', '1234')], sanctioning: [onShow('NSBA')] }, { associations: null });
    expect(screen.queryByRole('checkbox', { name: /APHA/ })).toBeNull();
    expect(screen.getByRole('alert').textContent).toContain('The breed associations and clubs could not be loaded.');
    await userEvent.type(field('Show name *')!, ' 2027');
    await save();
    await waitFor(() => expect(sent).toHaveLength(1));
    expect(sent[0]).toMatchObject({ name: 'Spring Show 2027' });
    for (const key of ['breed_associations', 'club_ids', 'show_number', 'region'])
      expect(sent[0]).not.toHaveProperty(key);
  });
});

describe('what is different from its organization’s settings', () => {
  it('is highlighted as it is edited, and is not once it is the same', async () => {
    draw(
      { breed_associations: [breed('AQHA')], sanctioning: [onShow('NSBA')] },
      {
        organization: organization(
          { association_ids: ['a-apha', 'a-aqha'], entry_deadline_days_before: 14 },
          { bill: { association_ids: ['a-aqha', 'a-nsba'] } },
        ),
      },
    );
    // The bill's associations, and a day somebody has changed since.
    expect(screen.getByText('From the show bill. The NSBA is not selected as your organization’s default.')).toBeTruthy();
    expect(screen.getByText('The APHA is your organization’s default, and is not selected for this show.')).toBeTruthy();
    expect(screen.getByText(/^Different from your organization’s default settings: Fri, May 28, 14 days before/)).toBeTruthy();
    expect(screen.getByText(/^2 settings here are different from Paint & Quarter Club’s/)).toBeTruthy();

    await userEvent.click(box('NSBA'));
    expect(screen.queryByText(/The NSBA is not/)).toBeNull();
    await userEvent.click(box('APHA'));
    expect(screen.queryByText(/The APHA is your/)).toBeNull();
    expect(screen.getByText(/^1 setting here is different/)).toBeTruthy();
  });

  it('asks about a breed association or club that is not its default, and saves nothing until told', async () => {
    draw(
      { breed_associations: [breed('AQHA')] },
      { organization: organization({ association_ids: ['a-aqha'], entry_deadline_days_before: null }) },
    );
    await userEvent.click(box('NSBA'));
    expect(screen.getByText('The NSBA is not selected as your organization’s default.')).toBeTruthy();
    await save();
    expect(sent).toHaveLength(0);
    expect(screen.getByText(/confirm NSBA or cancel it/)).toBeTruthy();

    await userEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(box('NSBA').checked).toBe(false);
    expect(screen.queryByText(/confirm NSBA or cancel it/)).toBeNull();
    await userEvent.click(box('NSBA'));
    await userEvent.click(screen.getByRole('button', { name: 'Confirm and proceed' }));
    await save();
    await waitFor(() => expect(sent).toHaveLength(1));
    expect(sent[0]).toMatchObject({ club_ids: ['a-nsba'] });
  });

  it('is nothing at a show of no organization’s', () => {
    draw({ breed_associations: [breed('AQHA')] });
    expect(document.body.textContent).not.toMatch(/organization’s setting|different from/i);
  });
});
