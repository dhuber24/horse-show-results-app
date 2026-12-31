// Globals are imported rather than declared ambiently: see `safe-next.test.ts`.
import { beforeEach, describe, expect, it } from '@jest/globals';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ShowCharge } from '@/components/ShowChargesEditor';
import ClassFees, { type ClassPriceRow, type PriceJudges } from './ClassFees';

// The global `jest`, whose mocks are hoisted above the imports: see
// `lib/show-companies.test.ts`.
declare const jest: typeof import('@jest/globals').jest;
jest.mock('next/navigation', () => ({ useRouter: () => ({ refresh: jest.fn(), push: jest.fn() }) }));

/** The one place a show's class fees are set, each with what it is charged per (the
 *  owner, 2026-12-30). */

let id = 0;
const cls = (class_name: string, over: Partial<ClassPriceRow> = {}): ClassPriceRow => ({
  id: `c${++id}`,
  class_number: `${id}`,
  class_name,
  entry_fee_cents: 3600,
  entry_fee_unit: 'per_entry',
  association_code: 'APHA',
  sanctioning_codes: [],
  ...over,
});

const sent: { url: string; method?: string; body: Record<string, unknown> }[] = [];
let answer: { ok: boolean; json: () => Promise<unknown> };

beforeEach(() => {
  id = 0;
  sent.length = 0;
  answer = { ok: true, json: async () => ({}) };
  global.fetch = (async (url: string, init: RequestInit) => {
    sent.push({ url, method: init.method, body: JSON.parse(String(init.body)) });
    return answer;
  }) as unknown as typeof fetch;
});

const open = async (
  classes: ClassPriceRow[],
  judges: PriceJudges = { APHA: { count: 4, code: 'APHA' } },
  charges: ShowCharge[] = [],
) => {
  render(
    <ClassFees
      showId="s1"
      initialClasses={classes}
      judges={judges}
      charges={charges}
      associations={[{ id: 'a', code: 'APHA' }]}
      feeJudges={[{ whose: null, count: 4, code: 'APHA' }]}
      judgesHref="/judges"
    />,
  );
  await userEvent.click(screen.getByRole('button', { name: /Class Fees/ }));
};
const rows = () => screen.getAllByRole('button', { name: /(Show|Hide) classes/ }).map((b) => b.closest('li')!);
const titles = () => rows().map((row) => row.querySelector('span.font-semibold')?.textContent);
const price = (row: HTMLElement) => within(row).getAllByRole('textbox')[0];
const per = (row: HTMLElement) => within(row).getAllByRole('combobox')[0];

describe('a price for a group of classes', () => {
  it('is saved with what it is charged per, for every class in the group at once', async () => {
    await open([cls('Trail'), cls('Showmanship'), cls('Leadline', { entry_fee_cents: 500 })]);
    const row = rows()[1];
    await userEvent.clear(price(row));
    await userEvent.type(price(row), '9');
    await userEvent.selectOptions(per(row), 'per_judge_per_entry');
    await userEvent.click(within(row).getByRole('button', { name: 'Set 2 classes' }));

    expect(sent).toEqual([
      {
        url: '/api/shows/s1/classes/entry-fee',
        method: 'POST',
        body: { class_ids: ['c1', 'c2'], entry_fee_cents: 900, entry_fee_unit: 'per_judge_per_entry' },
      },
    ]);
    await waitFor(() => expect(titles()).toEqual(['$5.00', '$9.00 per judge, per class']));
  });

  it('offers what a club’s fee is offered, and so much for each judge', async () => {
    await open([cls('Trail')]);
    expect(
      within(per(rows()[0]))
        .getAllByRole('option')
        .map((o) => o.textContent),
    ).toEqual([
      'per class',
      'per judge, per class',
      'per exhibitor',
      'per horse',
      'per judge, per horse',
      'per judge, per exhibitor',
    ]);
  });

  it('says what it comes to before it is saved', async () => {
    await open([cls('Trail', { entry_fee_cents: 900 })]);
    const row = rows()[0];
    const said = async (unit: string) => {
      await userEvent.selectOptions(per(row), unit);
      return row.textContent;
    };
    expect(await said('per_judge_per_entry')).toContain('$36.00 with 4 APHA judges, for each class entered.');
    expect(await said('per_horse')).toContain('Charged once for each horse, however many of these classes it goes in.');
    expect(await said('per_exhibitor')).toContain('Charged once, however many of these classes an exhibitor enters.');
    expect(await said('per_judge_per_exhibitor')).toContain('$36.00 with 4 APHA judges, charged once,');
    expect(sent).toEqual([]);
  });

  it('says a price for each judge charges nothing before there are any', async () => {
    await open([cls('Trail', { entry_fee_unit: 'per_judge_per_horse' })], { APHA: { count: 0, code: null } });
    expect(rows()[0].textContent).toContain('This show has no judges yet, so nothing is charged until it does.');
  });

  it('is offered no save for an amount that is none, or for no change', async () => {
    await open([cls('Trail')]);
    const row = rows()[0];
    expect(within(row).queryByRole('button', { name: 'Set 1 class' })).toBeNull();
    await userEvent.clear(price(row));
    await userEvent.type(price(row), 'thirty');
    expect(within(row).queryByRole('button', { name: 'Set 1 class' })).toBeNull();
    expect(price(row).getAttribute('aria-invalid')).toBe('true');
  });

  it('keeps what was typed where the save is refused, and says why', async () => {
    await open([cls('Trail')]);
    answer = { ok: false, json: async () => ({ detail: 'One or more of those classes are not in this show' }) };
    const row = rows()[0];
    await userEvent.clear(price(row));
    await userEvent.type(price(row), '40');
    await userEvent.click(within(row).getByRole('button', { name: 'Set 1 class' }));
    expect((await screen.findByRole('alert')).textContent).toContain('not in this show');
    expect((price(rows()[0]) as HTMLInputElement).value).toBe('40');
  });
});

describe('the classes', () => {
  it('are grouped by whose they are, the open ones last, and by price', async () => {
    await open([
      cls('Open Trail', { association_code: null }),
      cls('All Breed Trail', { association_code: null, sanctioning_codes: ['WSCA'], entry_fee_cents: 1000 }),
      cls('AQHA Trail', { association_code: 'AQHA' }),
      cls('Rail'),
      cls('Trail', { entry_fee_unit: 'per_horse' }),
      cls('Halter', { entry_fee_cents: 0 }),
    ]);
    expect(screen.getAllByRole('heading', { level: 3, name: /classes$/ }).map((h) => h.textContent)).toEqual([
      'APHA classes',
      'AQHA classes',
      'WSCA classes',
      'Open classes',
    ]);
    expect(titles()).toEqual(['No fee yet', '$36.00', '$36.00 per horse', '$36.00', '$10.00', '$36.00']);
  });

  it('have no headings where they are all one association’s', async () => {
    await open([cls('Trail'), cls('Rail')]);
    expect(screen.queryAllByRole('heading', { level: 3, name: /classes$/ })).toEqual([]);
  });

  it('move one at a time to another price', async () => {
    await open([cls('Trail'), cls('Rail')]);
    await userEvent.click(screen.getByRole('button', { name: 'Show classes' }));
    const box = screen.getByRole('textbox', { name: 'Fee for #2 Rail' });
    await userEvent.clear(box);
    await userEvent.type(box, '50');
    await userEvent.click(within(box.closest('li')!).getByRole('button', { name: 'Save' }));
    expect(sent[0].body).toEqual({ class_ids: ['c2'], entry_fee_cents: 5000, entry_fee_unit: 'per_entry' });
    await waitFor(() => expect(titles()).toEqual(['$36.00', '$50.00']));
  });

  it('are made free, and not free, here', async () => {
    await open([cls('Leadline')]);
    await userEvent.click(screen.getByRole('button', { name: 'Show classes' }));
    await userEvent.click(screen.getByRole('checkbox', { name: '#1 Leadline is free to enter' }));
    expect(sent[0]).toEqual({
      url: '/api/classes',
      method: 'PATCH',
      body: { showId: 's1', classId: 'c1', is_free: true },
    });
    await waitFor(() => expect(titles()).toEqual(['Free']));

    await userEvent.click(screen.getByRole('button', { name: 'Show classes' }));
    await userEvent.click(screen.getByRole('checkbox', { name: '#1 Leadline is free to enter' }));
    await waitFor(() => expect(titles()).toEqual(['No fee yet']));
  });

  it('that are reached by qualifying are not listed as still to price', async () => {
    await open([cls('Grand & Reserve Mares', { entry_fee_cents: 0, entered_by_qualification: true })]);
    expect(titles()).toEqual(['Must qualify, no fee']);
    expect(rows()[0].textContent).toContain('Nobody signs up for these');
  });

  it('a futurity prices are only counted, and a price left on one can be taken off', async () => {
    await open([
      cls('Futurity Trail', { entry_fee_cents: 0, is_futurity_class: true }),
      cls('Futurity Halter', { is_futurity_class: true }),
    ]);
    expect(document.body.textContent).toContain('1 futurity class is priced by the futurity’s categories');
    expect(titles()).toEqual(['$36.00 on top of a futurity']);
    await userEvent.click(screen.getByRole('button', { name: 'Take this fee off' }));
    expect(sent[0].body).toEqual({ class_ids: ['c2'], entry_fee_cents: 0, entry_fee_unit: 'per_entry' });
  });
});

/** The owner, 2026-12-30: "Class Prices and Fees on Top of the Class Prices are redundant and
 *  should become one fee section". */
describe('the show’s other fees about its classes', () => {
  const fee = (label: string, over: Partial<ShowCharge>): ShowCharge => ({
    id: label,
    show_id: 's1',
    code: label,
    label,
    amount_cents: 500,
    unit: 'per_entry',
    notes: null,
    sort_order: 0,
    ...over,
  });

  it('are in the same section, an All Day fee being the only one to add', async () => {
    await open([cls('Trail')]);
    expect(document.body.textContent).toContain('charged instead of the class fees it covers');
    expect(document.body.textContent).not.toContain('Also charged for each class');
    await userEvent.click(screen.getByRole('button', { name: '+ Add an All Day fee' }));
    const charged = screen.getByRole('combobox', { name: 'Charged' });
    expect(
      within(charged)
        .getAllByRole('option')
        .map((o) => o.textContent),
    ).toEqual([
      'All Day — per horse, each day',
      'All Day — per exhibitor, each day',
      'All Day — per horse, whole show',
      'All Day — per exhibitor, whole show',
    ]);
  });

  it('that a show has for each class entered are listed to change or remove', async () => {
    await open([cls('Trail')], undefined, [
      fee('All Day', { unit: 'all_day_per_horse', amount_cents: 12500 }),
      fee('Cattle charge', {}),
    ]);
    expect(document.body.textContent).toContain('Also charged for each class');
    const names = screen.getAllByRole<HTMLInputElement>('textbox', { name: 'Fee name' }).map((box) => box.value);
    expect(names).toEqual(['All Day', 'Cattle charge']);
    // One for each class entered stays one, or is for each judge too.
    const units = screen.getAllByRole('combobox', { name: 'Charged' });
    expect(
      within(units[1])
        .getAllByRole('option')
        .map((o) => o.textContent),
    ).toEqual(['per class', 'per judge, per class']);

    await userEvent.click(screen.getByRole('button', { name: /Class Fees/ }));
    expect(document.body.textContent).toContain(
      '$36.00: 1 class · All Day: $125.00 All Day — per horse, each day · Cattle charge: $5.00 per class',
    );
  });

  it('keep what is typed while the section is folded', async () => {
    await open([cls('Trail')], undefined, [fee('Cattle charge', {})]);
    const amount = () => screen.getByRole<HTMLInputElement>('textbox', { name: 'Amount' });
    await userEvent.clear(amount());
    await userEvent.type(amount(), '7');
    await userEvent.click(screen.getByRole('button', { name: /Class Fees/ }));
    await userEvent.click(screen.getByRole('button', { name: /Class Fees/ }));
    expect(amount().value).toBe('7');
  });
});
