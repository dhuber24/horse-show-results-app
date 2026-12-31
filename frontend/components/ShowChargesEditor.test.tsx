// Globals are imported rather than declared ambiently: see `safe-next.test.ts`.
import { describe, expect, it } from '@jest/globals';
import { cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ClassJudges } from '@/lib/fee-units';
import ShowChargesEditor, { type ScopeClass, type ShowCharge } from './ShowChargesEditor';

// The global `jest`, whose mocks are hoisted above the imports: see
// `lib/show-companies.test.ts`.
declare const jest: typeof import('@jest/globals').jest;
jest.mock('next/navigation', () => ({ useRouter: () => ({ refresh: jest.fn(), push: jest.fn() }) }));

/** What a per-judge fee is said to cost while it is being added: each association's
 *  own judges for its classes, and the whole panel for an open one (2026-12-30). */

const ONE: ClassJudges[] = [{ whose: null, count: 3, code: null }];
const TWO: ClassJudges[] = [
  { whose: 'APHA', count: 3, code: 'APHA' },
  { whose: 'open', count: 5, code: null },
];
const added = async (judges: ClassJudges[], unit: string) => {
  render(<ShowChargesEditor showId="s1" initialCharges={[]} associations={[]} judges={judges} />);
  await userEvent.click(screen.getByRole('button', { name: /^Other Fees/ }));
  await userEvent.click(screen.getByRole('button', { name: '+ Add a fee' }));
  await userEvent.type(screen.getByPlaceholderText('0.00'), '5');
  await userEvent.selectOptions(screen.getByRole('combobox', { name: 'Charged' }), unit);
  return document.body.textContent;
};

describe('a per-judge fee', () => {
  it("multiplies by the show's judges", async () => {
    expect(await added(ONE, 'per_judge_per_horse')).toContain(
      '$5.00 × 3 judges = $15.00 for each horse they enter — in every class but the ones a club',
    );
  });

  it("multiplies by each association's own judges, and says a horse in both counts each judge once", async () => {
    const said = await added(TWO, 'per_judge_per_horse');
    expect(said).toContain(
      '$5.00 × 3 APHA judges = $15.00 for each horse they enter in APHA classes and × 5 judges = $25.00 in open classes',
    );
    expect(said).toContain('A horse in more than one of these is charged for each judge once.');
  });

  it('is for an exhibitor or a horse, and never for a class', async () => {
    await added(ONE, 'per_horse');
    expect(screen.getAllByRole('option').map((o) => o.textContent)).toEqual([
      'per exhibitor',
      'per horse',
      'per judge, per exhibitor',
      'per judge, per horse',
    ]);
    // What a class costs is a fee of its own, in Class Fees.
    expect(document.body.textContent).toContain('What a class costs is in Class Fees above.');
    expect(screen.queryByRole('button', { name: /Choose which classes/ })).toBeNull();
  });
});

/** An "AQHA fee" beside an "APHA fee" at a show for both (2026-12-30): each charges only
 *  its own association's classes. */
describe("a fee that is one association's", () => {
  const BREEDS = [
    { id: 'p', code: 'APHA' },
    { id: 'q', code: 'AQHA' },
  ];
  const charge = (over: Partial<ShowCharge>): ShowCharge => ({
    id: 'f1',
    show_id: 's1',
    code: 'office',
    label: 'Office fee',
    amount_cents: 500,
    unit: 'per_horse',
    notes: null,
    sort_order: 0,
    class_ids: [],
    association_id: null,
    association_code: null,
    ...over,
  });
  let sent: { method?: string; body: Record<string, unknown> }[];
  const open = async (charges: ShowCharge[] = [], associations = BREEDS, classes: ScopeClass[] = []) => {
    sent = [];
    globalThis.fetch = jest.fn(async (_url: unknown, init: RequestInit = {}) => {
      const body = JSON.parse(String(init.body));
      sent.push({ method: init.method, body });
      return { ok: true, json: async () => charge({ ...body, id: 'f1' }) };
    }) as unknown as typeof fetch;
    render(
      <ShowChargesEditor
        showId="s1"
        initialCharges={charges}
        associations={associations}
        judges={TWO}
        classes={classes}
      />,
    );
    await userEvent.click(screen.getByRole('button', { name: /^Other Fees/ }));
  };
  const whose = () => screen.getByRole<HTMLSelectElement>('combobox', { name: 'Charged for' });
  const chosen = () => whose().selectedOptions[0].textContent;
  const name = (text: string) => userEvent.type(screen.getByRole('textbox', { name: 'Fee name' }), text);

  it('starts as whose its name says, and says what it charges', async () => {
    await open();
    await userEvent.click(screen.getByRole('button', { name: '+ Add a fee' }));
    expect(chosen()).toBe('whole show');
    await name('APHA fee');
    await userEvent.type(screen.getByPlaceholderText('0.00'), '5');
    expect(chosen()).toBe('APHA classes only');
    expect(document.body.textContent).toContain('$5.00 for each horse they enter — in APHA classes only.');
    // Its own judges, and nobody else's.
    await userEvent.selectOptions(screen.getByRole('combobox', { name: 'Charged' }), 'per_judge_per_horse');
    expect(document.body.textContent).toContain(
      '$5.00 × 3 APHA judges = $15.00 for each horse they enter — in APHA classes only.',
    );
    await userEvent.click(screen.getByRole('button', { name: 'Add' }));
    expect(sent).toEqual([
      { method: 'POST', body: expect.objectContaining({ label: 'APHA fee', association_id: 'p' }) },
    ]);
  });

  it('is whose somebody picked, whatever it is called', async () => {
    await open();
    await userEvent.click(screen.getByRole('button', { name: '+ Add a fee' }));
    await userEvent.selectOptions(whose(), 'AQHA classes only');
    await name('APHA drug fee');
    expect(chosen()).toBe('AQHA classes only');
    await userEvent.selectOptions(whose(), 'whole show');
    expect(chosen()).toBe('whole show');
    await userEvent.type(screen.getByPlaceholderText('0.00'), '5');
    await userEvent.click(screen.getByRole('button', { name: 'Add' }));
    expect(sent[0].body.association_id).toBeNull();
  });

  it('charges the whole show on a fee there, until it is changed and saved', async () => {
    await open([charge({ label: 'AQHA fee' })]);
    expect(chosen()).toBe('whole show');
    expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Save' }).disabled).toBe(true);
    await userEvent.selectOptions(whose(), 'AQHA classes only');
    await userEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(sent).toEqual([{ method: 'PATCH', body: expect.objectContaining({ association_id: 'q' }) }]);
  });

  it('is still named where the show has left the association, and has no choice at an Open show', async () => {
    await open([charge({ association_id: 'x', association_code: 'PtHA' })], BREEDS.slice(0, 1));
    expect(chosen()).toBe('PtHA classes only');
    expect(within(whose()).getAllByRole('option')).toHaveLength(3);
    cleanup();
    await open([charge({})], []);
    expect(screen.queryByRole('combobox', { name: 'Charged for' })).toBeNull();
  });
});
