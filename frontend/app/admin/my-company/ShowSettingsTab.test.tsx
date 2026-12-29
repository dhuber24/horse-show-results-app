// Globals are imported rather than declared ambiently: see `safe-next.test.ts`.
import { beforeEach, describe, expect, it, jest } from '@jest/globals';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import RegistrationQuestions from '@/components/RegistrationQuestions';
import ShowSettingsTab from './ShowSettingsTab';
import type { MyCompany, ShowDefaults } from './types';

const DEFAULTS: ShowDefaults = {
  back_number_per: 'exhibitor',
  self_entry_closes: null,
  self_entry_days_before: null,
  entry_deadline_days_before: null,
  requires_coggins: true,
  requires_health_certificate: false,
  health_certificate_valid_days: 30,
  requires_vaccination: false,
  vaccination_valid_days: 365,
  vaccination_notes: null,
  requires_physical_document_check: true,
  requires_membership_card_check: true,
  requires_horse_age_check: true,
  requires_registration_papers_check: true,
  requires_class_eligibility_check: false,
  shavings_ban_outside: false,
  stall_per_horse_required: false,
  stall_inspection_required: false,
  stall_inspection_fee_cents: null,
  stall_groups_enabled: false,
  public_notes: null,
};
const COMPANY = { id: 'co-1', name: 'Valley Saddle Club', self_cancel_days_before: 0 } as MyCompany;

const puts: { url: string; body: Record<string, unknown> }[] = [];
const onChange = jest.fn();

beforeEach(() => {
  puts.length = 0;
  onChange.mockReset();
  global.fetch = jest.fn(async (url: unknown, init?: unknown) => {
    const body = JSON.parse(String((init as { body: string }).body));
    puts.push({ url: String(url), body });
    const kept = String(url).endsWith('/settings') ? { ...COMPANY, ...body } : { ...body, saved: true };
    return { ok: true, json: async () => kept } as Response;
  }) as unknown as typeof fetch;
});

const draw = () => render(<ShowSettingsTab company={COMPANY} defaults={DEFAULTS} onChange={onChange} />);
const save = () => userEvent.click(screen.getByRole('button', { name: 'Save show settings' }));
/** Every answer's words, its explanation included. */
const answers = (group: HTMLElement) =>
  within(group)
    .getAllByRole('radio')
    .map((radio) => radio.closest('label')?.textContent);
const selfEntry = () => screen.getByRole('group', { name: /Until when can exhibitors enter and scratch/ });

describe('Exhibitor Registration Settings', () => {
  it('asks about class changes in the words a show’s setup uses', () => {
    const nothing = () => undefined;
    const setup = render(
      <RegistrationQuestions
        entryDeadline=""
        selfEntryCloses=""
        selfEntryClosesOn=""
        endDate=""
        onEntryDeadline={nothing}
        onSelfEntryCloses={nothing}
        onSelfEntryClosesOn={nothing}
      />,
    );
    const asked = answers(selfEntry());
    setup.unmount();

    draw();
    expect(answers(selfEntry())).toEqual(['No default - Configure in each show setup', ...asked]);
  });

  it('leaves back numbers and the card and papers checks to Show Rules, and links there', () => {
    draw();
    expect(screen.queryByRole('group', { name: 'Back numbers' })).toBeNull();
    expect(screen.queryByRole('checkbox', { name: /Membership cards/ })).toBeNull();
    expect(screen.queryByRole('checkbox', { name: /Horse registration papers/ })).toBeNull();
    expect(screen.getByRole('link', { name: 'Show Rules' }).getAttribute('href')).toBe(
      '/admin/show-rules?company=co-1',
    );
  });

  it('holds the cancellation cut-off, with one Save for all of it', () => {
    draw();
    const section = screen.getByRole('group', { name: 'Exhibitor Registration Settings' });
    expect(within(section).getByText('Exhibitor cancellations')).toBeTruthy();
    expect(within(section).getAllByText('No default - Configure in each show setup')).toHaveLength(2);
    expect(screen.getAllByRole('button', { name: /^save/i })).toHaveLength(1);
    expect(screen.queryByText('At every show you run')).toBeNull();
    expect(screen.queryByText(/Step 1 of a new show fills these in/)).toBeNull();
    expect(screen.queryByText(/online payments from exhibitors/i)).toBeNull();
  });

  it('takes "Until a date" as days before the show', async () => {
    draw();
    expect(screen.queryByRole('spinbutton', { name: /own class changes close/ })).toBeNull();
    await userEvent.click(within(selfEntry()).getByRole('radio', { name: /Until a date/ }));
    const days = screen.getByRole('spinbutton', { name: /own class changes close/ });
    await userEvent.clear(days);
    await userEvent.type(days, '3');
    await save();
    await waitFor(() => expect(puts).toHaveLength(1));
    expect(puts[0].url).toBe('/api/my-company/co-1/show-defaults');
    expect(puts[0].body).toMatchObject({ self_entry_closes: 'on_date', self_entry_days_before: 3 });
  });

  it('writes the cut-off alone when nothing else changed, since it reaches every show', async () => {
    draw();
    const days = screen.getByRole('spinbutton', { name: /stop cancelling/ });
    await userEvent.clear(days);
    await userEvent.type(days, '10');
    await save();
    await waitFor(() => expect(onChange).toHaveBeenCalled());
    expect(puts).toEqual([{ url: '/api/my-company/co-1/settings', body: { self_cancel_days_before: 10 } }]);
    expect(screen.getByRole('status').textContent).toMatch(/every show you run/);
    expect(screen.getByRole('status').textContent).not.toMatch(/next new show/);
  });

  it('checks class eligibility at the desk only once the office asks for it', async () => {
    draw();
    const desk = screen.getByRole('group', { name: 'Checked at the registration desk' });
    const option = within(desk).getByRole('checkbox', { name: /Horse and Exhibitor Class Eligibility/ });
    expect((option as HTMLInputElement).checked).toBe(false);
    await userEvent.click(option);
    await save();
    await waitFor(() => expect(puts).toHaveLength(1));
    expect(puts[0].body).toMatchObject({ requires_class_eligibility_check: true, requires_horse_age_check: true });
  });

  it('leaves the cut-off alone when only a default changed', async () => {
    draw();
    await userEvent.click(screen.getByRole('checkbox', { name: /Ban outside shavings/ }));
    await save();
    await waitFor(() => expect(puts).toHaveLength(1));
    expect(puts[0].url).toBe('/api/my-company/co-1/show-defaults');
    expect(puts[0].body).toMatchObject({ shavings_ban_outside: true });
    expect(puts[0].body).not.toHaveProperty('back_number_per');
    expect(onChange).not.toHaveBeenCalled();
  });

  it('saves nothing while the cut-off is out of range', async () => {
    draw();
    const days = screen.getByRole('spinbutton', { name: /stop cancelling/ });
    await userEvent.clear(days);
    await save();
    expect(screen.getByRole('alert').textContent).toMatch(/Exhibitor cancellations/);
    expect(puts).toEqual([]);
  });
});
