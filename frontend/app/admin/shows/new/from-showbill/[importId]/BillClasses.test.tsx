// Globals are imported rather than declared ambiently: see `safe-next.test.ts`.
import { beforeEach, describe, expect, it, jest } from '@jest/globals';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';

import type { AssociationOption } from '@/components/AssociationSelect';
import type { BillLine, ChosenLines } from '@/lib/bill-classes';
import type { ShowBillImport } from '@/lib/showbill-import';
import BillClasses from './BillClasses';

/**
 * Whose each class on a show bill is, on its confirm page (the owner, 2026-12-30): an AQHA
 * show that NSBA sanctions, whose bill has a class of each, one that AQHA has no code for,
 * and an all breed one.
 */

const association = (code: string, association_type: 'breed' | 'club'): AssociationOption => ({
  id: `a-${code.toLowerCase()}`,
  code,
  name: code,
  association_type,
});
const [APHA, AQHA, NSBA] = [association('APHA', 'breed'), association('AQHA', 'breed'), association('NSBA', 'club')];

const printed = (number: string | null, name: string, bracket: string | null = null) => ({ number, name, bracket });
const TRAIL = { code: '237000', name: 'Trail', division: 'Amateur' };
const IMPORT = {
  id: 'imp',
  extracted: {
    classes: [
      printed('80', 'Amateur Trail', 'Amateur'),
      printed('80N', 'Amateur Trail NSBA'),
      printed('50', 'Lead Line'),
      printed(null, 'All Breed Trail'),
    ],
  },
  resolved: {
    class_codes: {
      'a-aqha': [TRAIL, TRAIL, null, TRAIL],
      'a-apha': [{ code: 'AT1', name: 'Am Trail', division: 'Amateur' }, null, null, null],
    },
  },
} as unknown as ShowBillImport;

const its = (whose: AssociationOption | null, code: string | null = null) => ({
  association_id: whose?.id ?? null,
  code,
});
const BILL: BillLine[] = [
  { classes: [its(AQHA, '237000')], why: 'On AQHA’s list' },
  { classes: [its(NSBA)], why: 'Marked NSBA on the bill' },
  { classes: [its(AQHA)], why: 'Not on AQHA’s list' },
  { classes: [its(null)], why: 'All breed on the bill' },
];
const LIST = [TRAIL, { code: '437000', name: 'Trail', division: 'Open' }];

let asked: unknown[];
let answer: () => Promise<{ ok: boolean; json: () => Promise<unknown> }>;
beforeEach(() => {
  asked = [];
  answer = async () => ({ ok: true, json: async () => BILL });
  global.fetch = jest.fn(async (url: unknown, init?: unknown) => {
    if (String(url).startsWith('/api/class-catalogs/')) return { ok: true, json: async () => ({ classes: LIST }) };
    asked.push(JSON.parse((init as { body: string }).body));
    return answer();
  }) as unknown as typeof fetch;
});

/** The section on its page, which keeps what the office says. */
let said: ChosenLines;
function Page({ breeds, clubs }: { breeds: AssociationOption[]; clubs: AssociationOption[] }) {
  const [chosen, setChosen] = useState<ChosenLines>({});
  said = chosen;
  return <BillClasses imp={IMPORT} breeds={breeds} clubs={clubs} chosen={chosen} onChange={setChosen} />;
}
const AT_AQHA = { breeds: [AQHA], clubs: [NSBA] };

/** The page with the section open. */
async function open() {
  const user = userEvent.setup();
  const page = render(<Page {...AT_AQHA} />);
  await screen.findByText('AQHA 2 (1 with no code), NSBA 1, open 1');
  await user.click(screen.getByRole('button', { name: /^Classes/ }));
  return { user, page };
}
const rows = () =>
  screen
    .getAllByRole('row')
    .slice(1)
    .map((row) =>
      within(row)
        .getAllByRole('cell')
        .map((cell) => cell.textContent),
    );
const editor = (of: string) => within(screen.getByRole('group', { name: `Whose class ${of} is` }));

describe('the classes on a show bill', () => {
  it('are counted by whose they are, and listed with why', async () => {
    const { user } = await open();
    expect(asked).toEqual([{ breed_association_ids: ['a-aqha'], club_ids: ['a-nsba'] }]);
    expect(rows()).toEqual([
      ['80', 'Amateur Trail · Amateur', 'AQHA 237000', 'Trail (Amateur) · On AQHA’s list'],
      ['80N', 'Amateur Trail NSBA', 'NSBA', 'Marked NSBA on the bill'],
      ['50', 'Lead Line', 'AQHA, no code', 'Not on AQHA’s list'],
      ['', 'All Breed Trail', 'Open class', 'All breed on the bill'],
    ]);
    await user.selectOptions(screen.getByRole('combobox', { name: 'Show' }), 'AQHA with no code (1)');
    expect(rows().map((row) => row[1])).toEqual(['Lead Line']);
  });

  it('are given to another by checking it, with the code its list has, and put back', async () => {
    const { user } = await open();
    await user.click(screen.getByRole('button', { name: /^Open class\. Change whose class All Breed Trail is/ }));
    expect(editor('All Breed Trail').getByText('With none checked it is an open class.')).toBeTruthy();
    await user.click(editor('All Breed Trail').getByRole('checkbox', { name: 'AQHA' }));
    expect(said).toEqual({ 3: [its(AQHA, '237000')] });
    // Run for both, it is a class of each.
    await user.click(editor('All Breed Trail').getByRole('checkbox', { name: 'NSBA' }));
    expect(said).toEqual({ 3: [its(AQHA, '237000'), its(NSBA)] });
    expect(rows()[3].slice(2)).toEqual(['AQHA 237000NSBA', 'Trail (Amateur) · Chosen on this page']);
    expect(editor('All Breed Trail').getByText(/^A class for each of AQHA and NSBA\. Only AQHA’s keeps/)).toBeTruthy();

    await user.click(editor('All Breed Trail').getByRole('button', { name: 'Back to what the bill says' }));
    expect(said).toEqual({});
    expect(editor('All Breed Trail').queryByRole('button', { name: 'Back to what the bill says' })).toBeNull();
  });

  it('take a code that is on the list, and no other', async () => {
    const { user } = await open();
    await user.click(screen.getByRole('button', { name: /^AQHA, no code\. Change/ }));
    const code = () => editor('50. Lead Line').getByRole('combobox', { name: 'AQHA code' });
    await user.type(code(), '99');
    await user.tab();
    expect(editor('50. Lead Line').getByText('Not a code on AQHA’s list, so it is not saved')).toBeTruthy();
    expect(said).toEqual({});
    await user.clear(code());
    await user.type(code(), '437000{Enter}');
    expect(said).toEqual({ 2: [its(AQHA, '437000')] });
    expect(rows()[2].slice(2)).toEqual(['AQHA 437000', 'Trail (Open) · Chosen on this page']);
  });

  it('are worked out again as an association is checked, and none is anybody’s at an Open show', async () => {
    const { page } = await open();
    let settle = (_: { ok: boolean; json: () => Promise<unknown> }) => {};
    answer = () => new Promise((resolve) => (settle = resolve));
    page.rerender(<Page breeds={[APHA, AQHA]} clubs={[]} />);
    expect(await screen.findByRole('status')).toHaveProperty('textContent', 'Working out whose each class is…');
    settle({
      ok: true,
      json: async () => [{ classes: [its(APHA, 'AT1'), its(AQHA, '237000')], why: 'On APHA’s and AQHA’s lists' }],
    });
    await waitFor(() => expect(rows()).toHaveLength(1));
    expect(rows()[0].slice(2)).toEqual([
      'APHA AT1AQHA 237000',
      'Am Trail (Amateur) · Trail (Amateur) · On APHA’s and AQHA’s lists',
    ]);

    page.rerender(<Page breeds={[]} clubs={[]} />);
    expect(page.container.textContent).toBe('');
  });

  it('say so where they cannot be worked out', async () => {
    answer = async () => ({ ok: false, json: async () => null });
    render(<Page {...AT_AQHA} />);
    expect(
      await screen.findByText(/^Whose each class is could not be worked out to show here\. Create the show/),
    ).toBeTruthy();
  });
});
