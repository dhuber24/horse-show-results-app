// Globals are imported rather than declared ambiently: see `safe-next.test.ts`.
import { describe, expect, it, jest } from '@jest/globals';
import { fireEvent, render as renderDom, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ReactElement } from 'react';

import { LayoutModeProvider } from '@/components/LayoutMode';
import { exampleShowYear, type DivisionRequirement, type EntryRequirements, type Judging } from '@/lib/show-rules';
import EntryRequirementsEditor, { type EntryRequirementsBody } from './EntryRequirementsEditor';
import JudgingEditor from './JudgingEditor';

const render = (ui: ReactElement) => renderDom(<LayoutModeProvider layout="desktop">{ui}</LayoutModeProvider>);
const SAVE = /^save$/i;

const PLACES_OFF = 'Off — a class is posted with however many places the judge gives.';

describe('JudgingEditor', () => {
  const OFF: Judging = { places_required: null, ties_must_be_broken: false };

  it('starts with both rules off and nothing to save', () => {
    render(<JudgingEditor owner="show" initial={OFF} onSave={async (body) => body} />);
    const off = [
      screen.getByLabelText(PLACES_OFF),
      screen.getByLabelText('Off — a tie may stand when the class is posted.'),
    ] as HTMLInputElement[];
    expect(off.every((radio) => radio.checked)).toBe(true);
    expect((screen.getByRole('button', { name: SAVE }) as HTMLButtonElement).disabled).toBe(true);
  });

  it('requires a number of places once places are on', async () => {
    const user = userEvent.setup();
    const onSave = jest.fn(async (body: Judging) => body);
    render(<JudgingEditor owner="show" initial={OFF} onSave={onSave} />);
    await user.click(screen.getByLabelText('Each judge places at least'));
    await user.click(screen.getByRole('button', { name: SAVE }));
    expect(onSave).not.toHaveBeenCalled();
    expect(screen.getByRole('alert').textContent).toMatch(/1 to 20, or turn it off/);

    await user.type(screen.getByLabelText('Places each judge must give'), '21');
    await user.click(screen.getByRole('button', { name: SAVE }));
    expect(onSave).not.toHaveBeenCalled();

    await user.clear(screen.getByLabelText('Places each judge must give'));
    await user.type(screen.getByLabelText('Places each judge must give'), '5');
    await user.click(screen.getByLabelText('Ties must be broken', { exact: false }));
    await user.click(screen.getByRole('button', { name: SAVE }));
    expect(onSave).toHaveBeenCalledWith({ places_required: 5, ties_must_be_broken: true });
    expect(await screen.findByText('Saved.')).toBeTruthy();
    // Saved, both sections fold to their lines.
    expect(screen.getByText('5 places required before a class is posted')).toBeTruthy();
    expect(screen.getByText('Ties must be broken before a class is posted')).toBeTruthy();
  });

  it('turns places off again by sending none', async () => {
    const user = userEvent.setup();
    const onSave = jest.fn(async (body: Judging) => body);
    render(<JudgingEditor owner="show" initial={{ places_required: 7, ties_must_be_broken: true }} onSave={onSave} />);
    const placesOff = screen.getByLabelText(PLACES_OFF);
    await user.click(placesOff);
    await user.click(screen.getByRole('button', { name: SAVE }));
    expect(onSave).toHaveBeenCalledWith({ places_required: null, ties_must_be_broken: true });
  });

  it('shows what the save refused', async () => {
    const user = userEvent.setup();
    render(
      <JudgingEditor
        owner="organization"
        initial={OFF}
        onSave={async () => {
          throw new Error('You can only manage the staff of an organization you work for.');
        }}
      />,
    );
    await user.click(screen.getByLabelText('Ties must be broken', { exact: false }));
    await user.click(screen.getByRole('button', { name: SAVE }));
    expect((await screen.findByRole('alert')).textContent).toMatch(/organization you work for/);
    expect(screen.getByText(/Every new show starts with these/)).toBeTruthy();
  });
});

describe('EntryRequirementsEditor', () => {
  /** What the backend saves: a date part sent as null keeps the division's own. */
  const applied = (d: DivisionRequirement, sent: EntryRequirementsBody['divisions'][number]): DivisionRequirement => ({
    ...d,
    ...sent,
    age_date_month: sent.age_date_month ?? d.age_date_month,
    age_date_day: sent.age_date_day ?? d.age_date_day,
    age_date_year_before: sent.age_date_year_before ?? d.age_date_year_before,
  });
  const REQ: EntryRequirements = {
    show_start_date: '2027-03-05',
    requires_membership_card_check: true,
    requires_registration_papers_check: true,
    divisions: [
      {
        id: 'd-open',
        name: 'Open',
        label: 'Open',
        age_min: null,
        age_max: null,
        age_as_of: 'date',
        age_date_month: 1,
        age_date_day: 1,
        age_date_year_before: false,
        requires_relationship_to_owner: false,
        attestation_text: null,
        required_card: null,
        rider_statuses: null,
      },
      {
        id: 'd-am',
        name: 'Amateur',
        label: 'Amateur',
        age_min: null,
        age_max: null,
        age_as_of: 'date',
        age_date_month: 1,
        age_date_day: 1,
        age_date_year_before: false,
        requires_relationship_to_owner: false,
        attestation_text: null,
        required_card: 'Amateur',
        rider_statuses: null,
      },
    ],
  };
  const saveAs = () =>
    jest.fn(
      async (body: EntryRequirementsBody): Promise<EntryRequirements> => ({
        show_start_date: REQ.show_start_date,
        requires_membership_card_check: body.requires_membership_card_check,
        requires_registration_papers_check: body.requires_registration_papers_check,
        divisions: REQ.divisions.map((d) => applied(d, body.divisions.find((x) => x.id === d.id)!)),
      }),
    );

  it('shows each division with what it asks for', () => {
    render(<EntryRequirementsEditor owner="show" initial={REQ} onSave={saveAs()} />);
    expect((screen.getByLabelText('Amateur: an entry needs a competition card') as HTMLInputElement).checked).toBe(
      true,
    );
    expect((screen.getByLabelText('Amateur: which card') as HTMLInputElement).value).toBe('Amateur');
    expect((screen.getByLabelText('Open: an entry needs a competition card') as HTMLInputElement).checked).toBe(false);
    expect(screen.queryByLabelText('Open: which card')).toBeNull();
    expect((screen.getByRole('button', { name: SAVE }) as HTMLButtonElement).disabled).toBe(true);
  });

  it('asks for the words of a statement it is ticked for', async () => {
    const user = userEvent.setup();
    const onSave = saveAs();
    render(<EntryRequirementsEditor owner="show" initial={REQ} onSave={onSave} />);
    await user.click(screen.getByLabelText('Open: exhibitors sign a statement'));
    await user.click(screen.getByRole('button', { name: SAVE }));
    expect(onSave).not.toHaveBeenCalled();
    expect(screen.getByRole('alert').textContent).toMatch(/^Open: type the statement exhibitors sign/);

    await user.type(screen.getByLabelText('What an exhibitor entering Open signs'), 'I am eligible.');
    await user.click(screen.getByLabelText("Open: ask the rider's relationship to the horse's owner"));
    await user.click(screen.getByLabelText('Membership cards', { exact: false }));
    await user.click(screen.getByRole('button', { name: SAVE }));
    expect(onSave).toHaveBeenCalledWith({
      requires_membership_card_check: false,
      requires_registration_papers_check: true,
      divisions: [
        {
          id: 'd-open',
          age_as_of: 'date',
          age_date_month: 1,
          age_date_day: 1,
          age_date_year_before: false,
          requires_relationship_to_owner: true,
          attestation_text: 'I am eligible.',
          required_card: null,
          rider_statuses: null,
        },
        {
          id: 'd-am',
          age_as_of: 'date',
          age_date_month: 1,
          age_date_day: 1,
          age_date_year_before: false,
          requires_relationship_to_owner: false,
          attestation_text: null,
          required_card: 'Amateur',
          rider_statuses: null,
        },
      ],
    });
    expect(await screen.findByText('Saved.')).toBeTruthy();
  });

  it('sends no card once the box is unticked, and needs a kind while it is ticked', async () => {
    const user = userEvent.setup();
    const onSave = saveAs();
    render(<EntryRequirementsEditor owner="show" initial={REQ} onSave={onSave} />);
    await user.clear(screen.getByLabelText('Amateur: which card'));
    await user.click(screen.getByRole('button', { name: SAVE }));
    expect(onSave).not.toHaveBeenCalled();
    expect(screen.getByRole('alert').textContent).toMatch(/^Amateur: name the card/);
    await user.click(screen.getByLabelText('Amateur: an entry needs a competition card'));
    await user.click(screen.getByRole('button', { name: SAVE }));
    expect(onSave.mock.calls[0][0].divisions[1]).toEqual({
      id: 'd-am',
      age_as_of: 'date',
      age_date_month: 1,
      age_date_day: 1,
      age_date_year_before: false,
      requires_relationship_to_owner: false,
      attestation_text: null,
      required_card: null,
      rider_statuses: null,
    });
  });

  it('keeps Open riders out of the Amateur division once Open is unticked', async () => {
    const user = userEvent.setup();
    const onSave = saveAs();
    render(<EntryRequirementsEditor owner="show" initial={REQ} onSave={onSave} />);
    const open = screen.getByLabelText('Amateur: Open riders may enter') as HTMLInputElement;
    expect(open.checked).toBe(true);
    await user.click(open);
    await user.click(screen.getByLabelText('Amateur: Youth riders may enter'));
    await user.click(screen.getByRole('button', { name: SAVE }));
    // All three is every rider, and goes as null.
    expect(onSave.mock.calls[0][0].divisions.map((d) => d.rider_statuses)).toEqual([null, ['amateur']]);
    expect(await screen.findByText('1 of 2 divisions lets in only some rider statuses')).toBeTruthy();
  });

  it('opens with the statuses a division lets in', () => {
    const limited: EntryRequirements = {
      ...REQ,
      divisions: REQ.divisions.map((d) => (d.id === 'd-am' ? { ...d, rider_statuses: ['amateur'] } : d)),
    };
    render(<EntryRequirementsEditor owner="show" initial={limited} onSave={saveAs()} />);
    const ticked = (label: string) => (screen.getByLabelText(label) as HTMLInputElement).checked;
    expect(ticked('Amateur: Youth riders may enter')).toBe(false);
    expect(ticked('Amateur: Amateur/Non-Pro riders may enter')).toBe(true);
    expect(ticked('Amateur: Open riders may enter')).toBe(false);
    expect(ticked('Open: Open riders may enter')).toBe(true);
  });

  it('will not save a division nobody may enter', async () => {
    const user = userEvent.setup();
    const onSave = saveAs();
    render(<EntryRequirementsEditor owner="show" initial={REQ} onSave={onSave} />);
    for (const status of ['Youth', 'Amateur/Non-Pro', 'Open'])
      await user.click(screen.getByLabelText(`Open: ${status} riders may enter`));
    await user.click(screen.getByRole('button', { name: SAVE }));
    expect(onSave).not.toHaveBeenCalled();
    expect(screen.getByRole('alert').textContent).toMatch(/^Open: tick at least one rider status/);
  });

  it('says where divisions come from when there are none', () => {
    render(<EntryRequirementsEditor owner="organization" initial={{ ...REQ, divisions: [] }} onSave={saveAs()} />);
    expect(screen.getByText('No divisions yet.')).toBeTruthy();
    expect(screen.getByText(/Add them on the Divisions & Events page/)).toBeTruthy();
  });

  it('says no division has rider ages, and where to type them', () => {
    render(<EntryRequirementsEditor owner="show" initial={REQ} onSave={saveAs()} />);
    expect(
      screen.getByText(
        /No division has rider ages, so every division is open to every age\. Type ages beside a division on the Divisions & Events step/,
      ),
    ).toBeTruthy();
    expect(screen.queryAllByLabelText(/how a rider's age is counted/)).toHaveLength(0);
  });

  const YOUTH: DivisionRequirement = {
    ...REQ.divisions[0],
    id: 'd-youth',
    name: 'Youth',
    label: 'Youth (14-18)',
    age_min: 14,
    age_max: 18,
  };
  const WITH_YOUTH: EntryRequirements = { ...REQ, divisions: [YOUTH, ...REQ.divisions] };
  const saveWithYouth = () =>
    jest.fn(
      async (body: EntryRequirementsBody): Promise<EntryRequirements> => ({
        ...WITH_YOUTH,
        divisions: WITH_YOUTH.divisions.map((d) => applied(d, body.divisions.find((x) => x.id === d.id)!)),
      }),
    );
  const PROMPT = "Youth (14-18): Choose the date GaitDesk uses to determine the rider's age at the time of the event";

  it("lists the divisions with ages, each with how it counts a rider's age", () => {
    render(<EntryRequirementsEditor owner="show" initial={WITH_YOUTH} onSave={saveWithYouth()} />);
    const select = screen.getByLabelText("Youth (14-18): how a rider's age is counted") as HTMLSelectElement;
    expect(select.value).toBe('date');
    expect(screen.getAllByLabelText(/how a rider's age is counted/)).toHaveLength(1);
    expect(screen.getByText('14-18')).toBeTruthy();
    expect(
      screen.getByText('A division with no rider ages is open to every age, and is not listed here.'),
    ).toBeTruthy();
    expect(Array.from(select.options).map((o) => o.textContent)).toEqual([
      'Age on a date you choose',
      "Age they turn during the show's year",
      "Age on the show's first day",
    ]);
  });

  it("picks the date on a calendar of the show's year and the year before it", async () => {
    const user = userEvent.setup();
    const onSave = saveWithYouth();
    render(<EntryRequirementsEditor owner="show" initial={WITH_YOUTH} onSave={onSave} />);
    const picker = screen.getByLabelText(PROMPT) as HTMLInputElement;
    expect(picker.type).toBe('date');
    expect(picker.value).toBe('2027-01-01');
    expect([picker.min, picker.max]).toEqual(['2026-01-01', '2027-12-31']);
    expect(screen.getByText("A rider's age on January 1, 2027 is their age for all of 2027.")).toBeTruthy();

    // The owner's example: December 1, 2026 sets each rider's age for all of 2027.
    fireEvent.change(picker, { target: { value: '2026-12-01' } });
    expect(screen.getByText("A rider's age on December 1, 2026 is their age for all of 2027.")).toBeTruthy();
    await user.click(screen.getByRole('button', { name: SAVE }));
    expect(onSave.mock.calls[0][0].divisions[0]).toEqual({
      id: 'd-youth',
      age_as_of: 'date',
      age_date_month: 12,
      age_date_day: 1,
      age_date_year_before: true,
      requires_relationship_to_owner: false,
      attestation_text: null,
      required_card: null,
      rider_statuses: null,
    });
    // Folded once saved, to a line saying how the ages are counted.
    expect(
      await screen.findByText('1 of 3 divisions has rider ages, counted on December 1 of the year before the show'),
    ).toBeTruthy();
  });

  it('needs a date while it counts on one, and hides the calendar for the other ways', async () => {
    const user = userEvent.setup();
    const onSave = saveWithYouth();
    render(<EntryRequirementsEditor owner="show" initial={WITH_YOUTH} onSave={onSave} />);
    fireEvent.change(screen.getByLabelText(PROMPT), { target: { value: '' } });
    expect(screen.getByText('Choose a day in 2026 or 2027.')).toBeTruthy();
    await user.click(screen.getByRole('button', { name: SAVE }));
    expect(onSave).not.toHaveBeenCalled();
    expect(screen.getByRole('alert').textContent).toBe(
      "Youth (14-18): choose a date in 2026 or 2027 to count a rider's age on.",
    );

    await user.selectOptions(screen.getByLabelText("Youth (14-18): how a rider's age is counted"), 'show_day');
    expect(screen.queryByLabelText(PROMPT)).toBeNull();
    await user.click(screen.getByRole('button', { name: SAVE }));
    // The date the picker no longer holds is left as the division had it.
    expect(onSave.mock.calls[0][0].divisions[0]).toMatchObject({
      age_as_of: 'show_day',
      age_date_month: null,
      age_date_day: null,
      age_date_year_before: null,
    });
  });

  it("shows an organization's date for an example show year, kept as a day of each show's own", () => {
    const year = exampleShowYear(new Date());
    const before = { ...YOUTH, age_date_month: 12, age_date_day: 1, age_date_year_before: true };
    render(
      <EntryRequirementsEditor
        owner="organization"
        initial={{ ...WITH_YOUTH, show_start_date: undefined, divisions: [before] }}
        onSave={saveWithYouth()}
      />,
    );
    expect((screen.getByLabelText(PROMPT) as HTMLInputElement).value).toBe(`${year - 1}-12-01`);
    expect(
      screen.getByText(
        `For a show in ${year}, a rider's age on December 1, ${year - 1} is their age for all of ${year}.`,
      ),
    ).toBeTruthy();
  });
});
