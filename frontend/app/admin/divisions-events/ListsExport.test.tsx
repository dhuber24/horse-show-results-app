// Globals are imported rather than declared ambiently: see `safe-next.test.ts`.
import { beforeEach, describe, expect, it } from '@jest/globals';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

import ListsEditor, { type ListStore } from '@/components/show-rules/ListsEditor';
import type { CompanyClass } from '@/lib/company-classes';
import { csvTemplate } from '@/lib/list-csv';
import type { CompanyShowRules, ListTab } from '@/lib/show-rules';
import { downloadSheet } from '../../../lib/xlsx';
import CompanyListsClient from './CompanyListsClient';

// The global `jest`, whose mocks are hoisted above the imports: see
// `lib/show-companies.test.ts`. What the file itself holds is in `lib/xlsx.test.ts`.
declare const jest: typeof import('@jest/globals').jest;
jest.mock('../../../lib/xlsx', () => ({ downloadSheet: jest.fn() }));
const saved = jest.mocked(downloadSheet);

/** Saving a list as an Excel file (the owner's request, 2026-12-28), on each of
 *  the three tabs. */

const own = (id: string, name: string, more: Partial<CompanyClass> = {}): CompanyClass => ({
  id,
  name,
  division_id: 'd-open',
  discipline_id: 'e-trail',
  association_code: null,
  class_code: null,
  code_listed: false,
  ...more,
});

const PAGE = {
  divisions: [
    { id: 'd-open', name: 'Open', age_min: null, age_max: null },
    { id: 'd-am', name: 'Amateur', association_code: 'APHA', age_min: 19, age_max: null },
    { id: 'd-jr', name: 'Jr.', age_min: 11, age_max: 13 },
  ],
  disciplines: [
    { id: 'e-trail', name: 'Trail', default_score_type: 'pattern' },
    { id: 'e-ranch', name: 'Ranch Pleasure', association_code: 'APHA', default_score_type: 'pattern' },
  ],
  classes: [
    own('c-1', 'Am Ranch Pleasure All Ages', {
      division_id: 'd-am',
      discipline_id: 'e-ranch',
      association_code: 'APHA',
      class_code: 'APR1',
      code_listed: true,
    }),
    own('c-2', 'Trail Open'),
    own('c-3', 'Trail Jr.', { division_id: 'd-jr' }),
  ],
} as unknown as CompanyShowRules;

const draw = (tab: ListTab, page = PAGE) =>
  render(<CompanyListsClient companyId="co-1" companyName="River City S.C." initial={page} initialTab={tab} />);

const exportButton = () => screen.queryByRole('button', { name: /^Export/ });
const press = (user: ReturnType<typeof userEvent.setup>, name: string) =>
  user.click(screen.getByRole('button', { name }));

describe('exporting a list', () => {
  beforeEach(() => {
    saved.mockClear();
    window.history.replaceState(null, '', '/admin/divisions-events');
  });

  it('saves the ticked classes, each with its association and code, and is there only while some are', async () => {
    const user = userEvent.setup();
    draw('classes');
    expect(exportButton()).toBeNull();
    const headings = ['Association', 'Code', 'Class', 'Division', 'Event'];
    const coded = ['APHA', 'APR1', 'Am Ranch Pleasure All Ages', 'Amateur', 'Ranch Pleasure'];
    const [open, junior] = [
      [null, null, 'Trail Open', 'Open', 'Trail'],
      [null, null, 'Trail Jr.', 'Jr.', 'Trail'],
    ];
    await user.click(screen.getByLabelText('Select every class'));
    await press(user, 'Export 3 classes to Excel');
    expect(saved).toHaveBeenLastCalledWith('river-city-s-c-classes.xlsx', {
      name: 'Classes',
      headings,
      rows: [coded, open, junior],
    });

    await user.click(screen.getByLabelText('Select every class'));
    expect(exportButton()).toBeNull();
    await user.click(screen.getByLabelText('Select Trail Jr.'));
    await press(user, 'Export 1 class to Excel');
    expect(saved.mock.lastCall![1].rows).toEqual([junior]);
  });

  it('saves none of the ticked classes a narrowed list has put away', async () => {
    const user = userEvent.setup();
    const trail = Array.from({ length: 9 }, (_, i) => own(`t-${i}`, `Trail ${i}`));
    draw('classes', { ...PAGE, classes: [...PAGE.classes, ...trail] });
    await user.click(screen.getByLabelText('Select Trail 0'));
    await user.selectOptions(screen.getByLabelText('Filter by division'), 'Jr.');
    expect(exportButton()).toBeNull();
    await user.click(screen.getByLabelText('Select the 1 shown'));
    await press(user, 'Export 1 class to Excel');
    expect(saved.mock.lastCall![1].rows.map((row) => row[2])).toEqual(['Trail Jr.']);
  });

  it('saves the divisions, each with its association and the ages on screen, under the headings an upload reads', async () => {
    const user = userEvent.setup();
    draw('divisions');
    expect(exportButton()).toBeNull();
    await user.type(screen.getByLabelText('Rider age to, Amateur'), '49');
    await user.click(screen.getByLabelText('Select every division'));
    await press(user, 'Export 3 divisions to Excel');
    const headings = ['Association', ...csvTemplate('division').split('\r\n')[0].split(',')];
    expect(saved).toHaveBeenLastCalledWith('river-city-s-c-divisions.xlsx', {
      name: 'Divisions',
      headings,
      rows: [
        ['APHA', 'Amateur', 19, 49],
        [null, 'Jr.', 11, 13],
        [null, 'Open', null, null],
      ],
    });

    await user.click(screen.getByLabelText('Select Jr.'));
    await press(user, 'Export 2 divisions to Excel');
    expect(saved.mock.lastCall![1].rows.map((row) => row[1])).toEqual(['Amateur', 'Open']);
  });

  it('saves the ticked events', async () => {
    const user = userEvent.setup();
    draw('events');
    expect(exportButton()).toBeNull();
    await user.click(screen.getByLabelText('Select Trail'));
    await press(user, 'Export 1 event to Excel');
    const headings = ['Association', csvTemplate('event').split('\r\n')[0]];
    const sheet = { name: 'Events', headings, rows: [[null, 'Trail']] };
    expect(saved).toHaveBeenLastCalledWith('river-city-s-c-events.xlsx', sheet);

    await user.click(screen.getByLabelText('Select every event'));
    await press(user, 'Export 2 events to Excel');
    expect(saved.mock.lastCall![1].rows).toEqual([
      ['APHA', 'Ranch Pleasure'],
      [null, 'Trail'],
    ]);
  });

  it('saves a show’s under their own names, whose each is having a column of its own', async () => {
    const user = userEvent.setup();
    render(
      <ListsEditor
        owner="show"
        store={{} as ListStore}
        initialDivisions={[]}
        initialEvents={[
          { id: 'e-1', name: 'Trail (APHA)', association_code: 'APHA' },
          { id: 'e-2', name: 'Trail', association_code: null },
        ]}
        whoseCanBe={['APHA']}
        associations={[]}
        exportFor="Spring Show"
        axis="event"
      />,
    );
    await user.click(screen.getByLabelText('Select every event'));
    await press(user, 'Export 2 events to Excel');
    expect(saved).toHaveBeenLastCalledWith('spring-show-events.xlsx', {
      name: 'Events',
      headings: ['Association', 'Event'],
      rows: [
        [null, 'Trail'],
        ['APHA', 'Trail'],
      ],
    });
  });
});
