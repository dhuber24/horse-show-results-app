// Globals are imported rather than declared ambiently: see `safe-next.test.ts`.
import { beforeEach, describe, expect, it } from '@jest/globals';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ShowClub } from '@/lib/show-clubs';
import SanctioningClient, { type SanctionedClass } from './SanctioningClient';

// The global `jest`, whose mocks are hoisted above the imports: see
// `lib/show-companies.test.ts`.
declare const jest: typeof import('@jest/globals').jest;
jest.mock('next/navigation', () => ({ useRouter: () => ({ refresh: jest.fn(), push: jest.fn() }) }));

/** Club Fees & Classes: what each of the show's clubs charges and approves. Which
 *  clubs is Step 1's question (2026-12-29). */

const club = (code: string, over: Partial<ShowClub> = {}): ShowClub => ({
  association_id: `a-${code.toLowerCase()}`,
  code,
  name: `${code} in full`,
  fee_amount_cents: 0,
  fee_unit: 'per_entry',
  class_ids: [],
  ...over,
});
const cls = (id: string, class_name: string): SanctionedClass => ({
  id,
  class_number: id.slice(1),
  class_name,
  class_date: '2027-06-11',
  entry_fee_cents: 2500,
});
const CLASSES = [cls('c1', 'Trail'), cls('c2', 'Halter')];
const draw = (clubs: ShowClub[], classes = CLASSES) =>
  render(<SanctioningClient showId="s1" clubs={clubs} classes={classes} judges={[]} />);
const fee = (code: string) => screen.getByLabelText<HTMLInputElement>(`${code} fee ($)`);
/** One club's section: the rest of the page has the same classes to tick. */
const section = (code: string) =>
  within(screen.getByLabelText(`Filter the classes ${code} approves by number or name`).closest('section')!);
const saveButton = () => screen.getByRole<HTMLButtonElement>('button', { name: 'Save club fees & classes' });

const sent: { method: string; url: string; body: unknown }[] = [];
let answer = { ok: true, body: {} as unknown };
beforeEach(() => {
  sent.length = 0;
  answer = { ok: true, body: {} };
  global.fetch = jest.fn(async (url: unknown, init?: unknown) => {
    const { method, body } = init as { method: string; body: string };
    sent.push({ method, url: String(url), body: JSON.parse(body) });
    return { ok: answer.ok, status: answer.ok ? 200 : 404, json: async () => answer.body } as Response;
  }) as unknown as typeof fetch;
});

describe("each club's fee and classes", () => {
  it('saves only the club that was changed, its fee and its classes together', async () => {
    draw([club('NRHA', { class_ids: ['c1'] }), club('NSBA')]);
    expect(saveButton().disabled).toBe(true);
    await userEvent.type(fee('NSBA'), '3');
    await userEvent.click(section('NSBA').getByRole('checkbox', { name: /Halter/ }));
    expect(document.body.textContent).toContain('$3.00 × 1 approved class = $3.00 on an entry in every one.');
    await userEvent.click(saveButton());
    await waitFor(() => expect(screen.queryByText('Club fees and classes saved.')).not.toBeNull());
    // Never the list of clubs, which is Step 1's.
    expect(sent).toEqual([
      {
        method: 'PUT',
        url: '/api/shows/s1/classes/sanctioning/a-nsba',
        body: { class_ids: ['c2'], fee_amount_cents: 300, fee_unit: 'per_entry' },
      },
    ]);
  });

  it('says why a club could not be saved, and keeps what was typed', async () => {
    draw([club('NSBA')]);
    await userEvent.type(fee('NSBA'), '3');
    answer = { ok: false, body: { detail: 'NSBA is not on this show any more. Check it on Step 1 to bring it back.' } };
    await userEvent.click(saveButton());
    expect((await screen.findByRole('alert')).textContent).toContain('NSBA is not on this show any more.');
    expect(fee('NSBA').value).toBe('3');
    expect(saveButton().disabled).toBe(false);
  });

  it('takes a fee before there are classes to approve', async () => {
    draw([club('NSBA')], []);
    expect(document.body.textContent).toContain('This show has no classes yet');
    await userEvent.type(fee('NSBA'), '3');
    await userEvent.click(saveButton());
    await waitFor(() => expect(sent).toHaveLength(1));
    expect(sent[0].body).toEqual({ class_ids: [], fee_amount_cents: 300, fee_unit: 'per_entry' });
  });

  it('says where clubs are picked, at a show with none', () => {
    draw([]);
    expect(document.body.textContent).toBe(
      'No club sanctions this show, so there is nothing to set here. Clubs are picked on Step 1, Basics & Staff.',
    );
  });
});
