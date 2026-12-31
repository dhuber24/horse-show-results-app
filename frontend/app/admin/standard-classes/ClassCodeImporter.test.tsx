// Globals are imported rather than declared ambiently: see `safe-next.test.ts`.
import { beforeEach, describe, expect, it } from '@jest/globals';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

import ClassCodeImporter, { type CatalogSummary } from './ClassCodeImporter';
import type { Answers, CodeQuestion, ReadHeading, Reading } from './ReadingPanel';

// The global `jest`, whose mocks are hoisted above the imports: see
// `lib/show-companies.test.ts`.
declare const jest: typeof import('@jest/globals').jest;
jest.mock('next/navigation', () => ({ useRouter: () => ({ refresh: () => {} }) }));

/** Uploading a class list GaitDesk has no reader for: what it asks, and what it sends (migration 266). */

const catalog: CatalogSummary = {
  breed_association_id: 'fqhr',
  breed_association_code: 'FQHR',
  active_count: 240,
  uncoded_count: 240,
  divisions: ['Novice Amateur', 'Open'],
  pdf_supported: false,
  last_import: null,
};

const heading = (text: string, division: string | null, more: Partial<ReadHeading> = {}): ReadHeading => ({
  text,
  division,
  answered: false,
  class_count: 2,
  first: '1001-O Mares',
  last: '1002-O Geldings',
  lines: text ? [text] : [],
  ...more,
});

const question = (code: string, name: string, more: Partial<CodeQuestion> = {}): CodeQuestion => ({
  code,
  name,
  heading: 'Halter Open',
  why: 'twice',
  use: code,
  answered: false,
  ...more,
});

const read = (more: Partial<Reading> = {}): Reading => ({
  headings: [heading('Halter Open', 'Open'), heading('Performance Novice', 'Novice Amateur')],
  codes: [],
  code_look: '9-A',
  example: '1001-O Mares',
  other_example: '1001 O Mares',
  dash_in_code: true,
  lines: [],
  not_headings: [],
  needs_answer: true,
  ...more,
});

const row = (code: string | null, name: string, division = 'Open') => ({
  key: code ?? `${division}:${name}`,
  code,
  name,
  division,
  sort_order: 1,
  notes: null,
});

const previewed = (reading: Reading | null, more: object = {}) => ({
  breed_association_id: 'fqhr',
  breed_association_code: 'FQHR',
  filename: 'list.pdf',
  parsed_count: 4,
  unchanged_count: 0,
  added: reading?.needs_answer ? [] : [row('1001-O', 'Mares')],
  changed: [],
  retired: [],
  kept: [],
  warnings: [],
  skipped: ['Return Completed Form(s) to:'],
  reading,
  ...more,
});

/** What the server answers each upload with, in turn. */
let replies: { status?: number; json: unknown }[];
let sent: { step: string; answers: Answers | null }[];

beforeEach(() => {
  replies = [];
  sent = [];
  global.fetch = jest.fn(async (input: unknown, init?: RequestInit) => {
    const url = String(input);
    if (url.endsWith('/classes')) return { ok: true, status: 200, json: async () => [] } as unknown as Response;
    const said = (init?.body as FormData).get('answers');
    sent.push({ step: url.split('/').pop() ?? '', answers: said ? JSON.parse(String(said)) : null });
    const { status = 200, json } = replies.shift() ?? { json: null };
    return { ok: status < 400, status, json: async () => json } as Response;
  }) as unknown as typeof fetch;
});

const setup = async (...answers: typeof replies) => {
  replies = answers;
  const user = userEvent.setup();
  render(<ClassCodeImporter catalogs={[catalog]} />);
  await user.upload(document.getElementById('classfile') as HTMLInputElement, new File(['%PDF-'], 'list.pdf'));
  await user.click(screen.getByRole('button', { name: 'Compare with catalog' }));
  return user;
};

const retype = async (user: ReturnType<typeof userEvent.setup>, label: string, text: string) => {
  const box = screen.getByLabelText(label);
  await user.clear(box);
  if (text) await user.type(box, text);
};

const agree = () => screen.getByRole('button', { name: 'Use this and compare' });

describe('ClassCodeImporter', () => {
  it('asks how a new PDF is laid out before it compares anything, and sends the answers to apply', async () => {
    const asked = read({ codes: [question('1021-O', 'Yearling Geldings'), question('1021-O', 'Handy Ranch Horse')] });
    const user = await setup(
      { json: previewed(asked) },
      { json: previewed(read({ needs_answer: false })) },
      { json: { added_count: 1, changed_count: 0, retired_count: 0, unchanged_count: 0, active_count: 241 } },
    );

    await screen.findByRole('heading', { name: 'Check how list.pdf was read' });
    expect(screen.queryByRole('button', { name: 'Apply to catalog' })).toBeNull();
    expect(screen.getByText('1021-O is on more than one class. Change one of them, or leave a class out.')).toBeTruthy();
    expect(agree()).toHaveProperty('disabled', true);

    await retype(user, 'Code for Handy Ranch Horse', '1061-O');
    await retype(user, 'Division for Performance Novice', 'Novice');
    await user.click(agree());

    await screen.findByText('New classes (1)');
    const answers = {
      code_look: '9-A',
      dash_in_code: true,
      headings: [
        { heading: 'Halter Open', division: 'Open' },
        { heading: 'Performance Novice', division: 'Novice' },
      ],
      lines: [],
      not_headings: [],
      codes: [
        { code: '1021-O', name: 'Yearling Geldings', heading: 'Halter Open', use: '1021-O' },
        { code: '1021-O', name: 'Handy Ranch Horse', heading: 'Halter Open', use: '1061-O' },
      ],
    };
    await user.click(screen.getByRole('button', { name: 'Apply to catalog' }));
    expect(await screen.findByText(/will read FQHR’s next PDF the same way/)).toBeTruthy();
    expect(sent).toEqual([
      { step: 'preview', answers: null },
      { step: 'preview', answers },
      { step: 'apply', answers },
    ]);
  });

  it('wants a division for every heading that is not left out, and no code for its classes', async () => {
    const asked = read({
      headings: [heading('Halter Open', 'Open'), heading('', '')],
      codes: [question('77', 'Page Total', { heading: '', why: 'odd', use: '77' })],
    });
    const user = await setup({ json: previewed(asked) }, { json: previewed(read({ needs_answer: false })) });

    await screen.findByText('Classes with no heading');
    expect(agree()).toHaveProperty('title', 'Name the division for one more heading, or leave its classes out.');
    expect(screen.getByLabelText('Code for Page Total')).toBeTruthy();
    await user.click(screen.getByRole('checkbox', { name: 'Leave out Classes with no heading' }));
    expect(screen.queryByLabelText('Code for Page Total')).toBeNull();
    await user.click(agree());
    await screen.findByText('New classes (1)');
    expect(sent[1].answers?.headings).toEqual([
      { heading: 'Halter Open', division: 'Open' },
      { heading: '', division: null },
    ]);
    expect(sent[1].answers?.codes).toEqual([]);
  });

  it('reads the file again when a line is or is not a heading, keeping what was typed', async () => {
    const user = await setup(
      { json: previewed(read()) },
      { json: previewed(read({ headings: [heading('Halter Open', 'Open')], not_headings: ['Performance Novice'] })) },
      { json: previewed(read()) },
      { json: previewed(read({ lines: ['Return Completed Form(s) to:'] })) },
    );
    await screen.findByLabelText('Division for Halter Open');
    await retype(user, 'Division for Halter Open', 'All Breed');

    await user.click(screen.getByRole('button', { name: 'Performance Novice is not a heading' }));
    expect(await screen.findByText('Not headings, as you said (1)')).toBeTruthy();
    expect(screen.getByLabelText('Division for Halter Open')).toHaveProperty('value', 'All Breed');

    await user.click(screen.getByRole('button', { name: 'Undo: Performance Novice' }));
    await screen.findByLabelText('Division for Performance Novice');
    await user.click(screen.getByRole('button', { name: 'Use as a heading: Return Completed Form(s) to:' }));
    await screen.findByLabelText('Division for Performance Novice');

    expect(sent.slice(1).map(({ answers }) => [answers?.lines, answers?.not_headings, answers?.headings])).toEqual([
      [[], ['Performance Novice'], []],
      [[], [], []],
      [['Return Completed Form(s) to:'], [], []],
    ]);
  });

  it('asks which part is the code, and reads again when it is the other', async () => {
    const other = read({ code_look: '9', example: '1001 O Mares', other_example: '1001-O Mares', dash_in_code: false });
    const user = await setup({ json: previewed(read()) }, { json: previewed(other) });
    const which = await screen.findByRole('group', { name: 'Which part is the code?' });
    await user.click(within(which).getByRole('radio', { name: '1001 O Mares' }));
    expect(await screen.findByRole('radio', { name: '1001 O Mares', checked: true })).toBeTruthy();
    expect(within(which).getAllByRole('radio').map((r) => r.closest('label')?.textContent)).toEqual([
      '1001-O Mares',
      '1001 O Mares',
    ]);
    expect(sent[1].answers).toMatchObject({ code_look: '9-A', dash_in_code: false });
  });

  it('says which code another class already has', async () => {
    const asked = [question('1021-O', 'Handy Ranch Horse', { why: 'misprint', use: '1021-O' })];
    const user = await setup(
      { json: previewed(read({ codes: asked })) },
      { json: previewed(read({ codes: [{ ...asked[0], use: '1001-O' }] })) },
      { status: 422, json: { detail: 'That file is larger than 10 MB.' } },
    );
    await screen.findByLabelText('Code for Handy Ranch Horse');
    await retype(user, 'Code for Handy Ranch Horse', '1001-o');
    await user.click(agree());
    expect((await screen.findByRole('alert')).textContent).toBe(
      'Another class in the file already has 1001-O. Change the code, or leave the class out.',
    );

    // A reading that fails leaves the questions, and what was typed, where they were.
    await retype(user, 'Code for Handy Ranch Horse', '1064-O');
    expect(screen.queryByRole('alert')).toBeNull();
    await user.click(agree());
    await screen.findByText('That file is larger than 10 MB.');
    expect(screen.getByLabelText('Code for Handy Ranch Horse')).toHaveProperty('value', '1064-O');
  });

  it('asks only about what is new, with the rest folded away', async () => {
    await setup({
      json: previewed(read({ headings: [heading('Halter Open', 'Open', { answered: true }), heading('Performance Prime', 'Prime')] })),
    });
    expect(await screen.findByRole('heading', { name: 'Headings (1 new)' })).toBeTruthy();
    const before = screen.getByText('1 answered before').closest('details') as HTMLDetailsElement;
    expect(before.open).toBe(false);
    expect(within(before).getByLabelText('Division for Halter Open')).toBeTruthy();
  });

  it('compares a PDF it knows straight away, and lets the reading be changed', async () => {
    const known = read({ needs_answer: false, headings: [heading('Halter Open', 'Open', { answered: true })] });
    const user = await setup(
      {
        json: previewed(known, {
          changed: [
            {
              key: 'x',
              code: null,
              before: row(null, 'Senior Youth Trail', 'Youth'),
              after: row('3001-Y', 'Trail', 'SR Youth'),
              fields: ['code', 'name', 'division'],
            },
          ],
          retired: [row(null, 'Prime Trail', 'Prime')],
        }),
      },
      { json: previewed(known) },
    );
    await screen.findByText('Changed (1)');
    expect(screen.getByText('3001-Y')).toBeTruthy();
    expect(screen.getByText('code added, name, division')).toBeTruthy();
    expect(screen.getByText(/One of these has no code, and this file gives every class one/)).toBeTruthy();

    await user.click(screen.getByRole('button', { name: 'Change how this file was read' }));
    await retype(user, 'Division for Halter Open', 'All Breed');
    await user.click(agree());
    await screen.findByText('New classes (1)');
    expect(sent[1].answers?.headings).toEqual([{ heading: 'Halter Open', division: 'All Breed' }]);
  });
});
