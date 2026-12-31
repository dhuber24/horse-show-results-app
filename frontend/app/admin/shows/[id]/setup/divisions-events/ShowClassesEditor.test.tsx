// Globals are imported rather than declared ambiently: see `safe-next.test.ts`.
import { beforeEach, describe, expect, it, jest } from '@jest/globals';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { AppRouterContext, type AppRouterInstance } from 'next/dist/shared/lib/app-router-context.shared-runtime';
import type { ComponentProps } from 'react';

import type { ClassCatalogRow } from '@/lib/class-catalogs';
import type { StandardClass } from '@/lib/show-classes-offered';
import { inRunningOrder, runningNumbers, type ShowClass } from '@/lib/show-schedule';
import { StepAutosaveProvider } from '../_lib/StepAutosave';
import ShowListsClient from './ShowListsClient';

/**
 * The Classes tab of a show's Divisions, Events & Classes step (the owner, 2026-12-30): the
 * organization's own Classes tab, and the three things a show has besides, its days, who
 * numbers the classes, and the order they run in. The Divisions and Events tabs are in
 * `ShowListsClient.test.tsx`.
 */

// jsdom has no layout, so nothing to scroll to: a class just added is brought into view.
Element.prototype.scrollIntoView = () => undefined;

const refresh = jest.fn();
const ROUTER = { refresh } as unknown as AppRouterInstance;
const [THU, FRI, SAT] = ['2027-05-06', '2027-05-07', '2027-05-08'];
const [Thu, Fri, Sat] = ['Thu, May 6', 'Fri, May 7', 'Sat, May 8'];

const APHA = { id: 'a-apha', code: 'APHA' };
const NSBA = { id: 'a-nsba', code: 'NSBA' };
type Whose = typeof APHA | null;
const of = (whose: Whose) => ({ association_id: whose?.id ?? null, association_code: whose?.code ?? null });

type Named = { id: string; name: string; association_id: string | null; association_code: string | null };
const named = (id: string, name: string, whose: Whose = APHA): Named => ({ id, name, ...of(whose) });
const DIVISIONS = [named('d-open', 'Open'), named('d-am', 'Amateur'), named('d-lead', 'Lead Line', null)];
const EVENTS = [named('e-trail', 'Trail'), named('e-halter', 'Halter'), named('e-costume', 'Costume', null)];

const aClass = (
  id: string,
  name: string,
  day: string,
  sort_order: number,
  { code, whose = APHA, ...more }: Partial<ShowClass> & { code?: string; whose?: Whose } = {},
): ShowClass => ({
  id,
  ring_id: 'r1',
  discipline_id: 'e-trail',
  division_id: 'd-open',
  class_number: String(sort_order),
  class_name: name,
  class_date: day,
  sort_order,
  entered_by_qualification: false,
  team_size: null,
  entry_count: 0,
  placed_count: 0,
  entry_fee_cents: 0,
  ...of(whose),
  associations: code ? [{ breed_association_code: whose?.code, association_class_code: code }] : [],
  ...more,
});

const standard = (name: string, division: string, event: string, more: Partial<StandardClass> = {}): StandardClass => ({
  id: `s-${name}`,
  name,
  division,
  event,
  division_id: DIVISIONS.find((d) => d.name === division)?.id ?? null,
  discipline_id: EVENTS.find((e) => e.name === event)?.id ?? null,
  association_code: 'APHA',
  class_code: null,
  ...more,
});
const listed = (name: string, code: string | null, division: string, event: string): ClassCatalogRow => ({
  id: `k-${name}`,
  code,
  name,
  division,
  sort_order: 0,
  notes: null,
  class_name: name,
  goes_in: division,
  event,
  division_id: DIVISIONS.find((d) => d.name === division)?.id ?? null,
  discipline_id: EVENTS.find((e) => e.name === event)?.id ?? null,
});
const APHAS_LIST = {
  association_id: APHA.id,
  association_code: 'APHA',
  association_name: 'APHA',
  association_type: 'breed',
  gives_codes: true,
  source_year: 2027 as number | null,
  classes: [
    listed('Open Trail', 'OTR', 'Open', 'Trail'),
    listed('Amateur Trail', 'ATR', 'Amateur', 'Trail'),
    listed('Youth Trail', 'YTR', 'Youth', 'Trail'),
  ],
};
const NSBAS_LIST = {
  ...APHAS_LIST,
  association_id: NSBA.id,
  association_code: 'NSBA',
  association_type: 'club',
  gives_codes: false,
  source_year: null,
  classes: [],
};

type Call = { method: string; url: string; body: Record<string, unknown> | null };

/** A show and its backend: what is sent is kept, and done to its lists. */
function aShow({
  classes = [] as ShowClass[],
  offered = [] as StandardClass[],
  left_out = [] as string[],
  lists = [APHAS_LIST] as (typeof APHAS_LIST)[],
  manual = false,
  associations = [APHA],
  start = THU,
  end = SAT,
  rings = [{ id: 'r1', name: 'Main Arena' }],
  refuse = {} as Record<string, string>,
  failReads = false,
} = {}) {
  const calls: Call[] = [];
  const held = {
    divisions: DIVISIONS.map((d) => ({ ...d })),
    events: EVENTS.map((e) => ({ ...e })),
    classes,
    manual,
    refuse,
    failReads,
  };
  let next = 1;
  const renumber = () => {
    const order = inRunningOrder(held.classes);
    const numbers = runningNumbers(order);
    held.classes = order.map((c, i) => ({
      ...c,
      sort_order: i + 1,
      class_number: held.manual ? c.class_number : numbers[i],
    }));
  };
  const put = (list: Named[], name: string, whose: Whose) => {
    const row = list.find((r) => r.name === name && r.association_id === (whose?.id ?? null));
    if (row) return row.id;
    list.push(named(`new-${next}`, name, whose));
    return `new-${next++}`;
  };
  const add = (name: string, division: string, event: string, day: string, whose: Whose, code?: string | null) => {
    const made = aClass(`n${next++}`, name, day, 999, {
      whose,
      ...(code && { code }),
      division_id: put(held.divisions, division, whose),
      discipline_id: put(held.events, event, whose),
    });
    held.classes = [...held.classes, made];
    return { id: made.id };
  };
  const change = (ids: string[], to: (c: ShowClass) => Partial<ShowClass>) => {
    held.classes = held.classes.map((c) => (ids.includes(c.id) ? { ...c, ...to(c) } : c));
  };
  const act = (path: string, method: string, body: Record<string, unknown>): unknown => {
    const ids = (body.class_ids ?? body.catalog_ids) as string[];
    const day = body.class_date as string;
    switch (path) {
      case 'standard':
        return offered
          .filter((s) => ids.includes(s.id))
          .map((s) => add(s.name, s.division, s.event, day, APHA, s.class_code));
      case 'from-catalog':
        return APHAS_LIST.classes
          .filter((r) => ids.includes(r.id))
          .map((r) => add(r.class_name, r.goes_in, r.event!, day, APHA, r.code));
      case 'custom': {
        const whose = associations.find((a) => a.id === body.association_id) ?? null;
        return (body.class_dates as string[]).map((d) =>
          add(body.class_name as string, body.division as string, body.event as string, d, whose),
        );
      }
      case 'repeat': {
        const some = held.classes.filter((c) => ids.includes(c.id));
        const has = (c: ShowClass) => held.classes.some((o) => o.class_date === day && o.class_name === c.class_name);
        const [already, again] = [some.filter(has), some.filter((c) => !has(c))];
        const made = again.map((c) => ({ ...c, id: `n${next++}`, class_date: day, sort_order: 999 }));
        held.classes = [...held.classes, ...made];
        return { class_date: day, class_ids: made.map((c) => c.id), already: already.map((c) => c.class_name) };
      }
      case 'day':
        return change(ids, () => ({ class_date: day, sort_order: 999 }));
      case 'ring':
        return change(ids, () => ({ ring_id: body.ring_id as string }));
      case 'team-size':
        return change(ids, () => ({ team_size: body.team_size as number | null }));
      case 'association': {
        const whose = associations.find((a) => a.id === body.association_id) ?? null;
        return change(ids, (c) => ({
          ...of(whose),
          associations: body.association_class_code
            ? [{ association_class_code: body.association_class_code as string }]
            : whose
              ? c.associations
              : [],
        }));
      }
      case 'bulk-delete':
        held.classes = held.classes.filter((c) => !ids.includes(c.id));
        return;
      case 'reorder':
        return change(ids, (c) => ({ sort_order: ids.indexOf(c.id) + 1 }));
      case 'numbering':
        held.manual = body.class_numbers_as_printed as boolean;
        return;
      default:
        if (method === 'DELETE') held.classes = held.classes.filter((c) => c.id !== path);
        else change([path], () => body as Partial<ShowClass>);
    }
  };
  global.fetch = jest.fn(async (input: unknown, init?: unknown) => {
    const url = String(input);
    const { method = 'GET', body: sent } = (init ?? {}) as { method?: string; body?: string };
    const answer = (json: unknown, status = 200) =>
      ({ ok: status < 400, status, json: async () => json }) as unknown as Response;
    const path = url.split('/classes/')[1] ?? '';
    if (method === 'GET') {
      if (held.failReads) return answer(null, 500);
      if (path === 'standard')
        return answer({
          classes: offered.map((s) => ({
            ...s,
            division_id: held.divisions.find((d) => d.name === s.division)?.id ?? null,
            discipline_id: held.events.find((e) => e.name === s.event)?.id ?? null,
          })),
          left_out,
        });
      if (path === 'catalog') return answer(lists);
      if (url.endsWith('/organization-settings')) return answer(null);
      return answer(
        url.endsWith('/classes')
          ? held.classes
          : [...(url.endsWith('/divisions') ? held.divisions : held.events)].map((r) => ({ ...r, class_count: 0 })),
      );
    }
    const body = sent ? (JSON.parse(sent) as Record<string, unknown>) : null;
    calls.push({ method, url: url.replace('/api/shows/s1/classes', ''), body });
    if (held.refuse[path]) return answer({ detail: held.refuse[path] }, 409);
    const did = act(path, method, body ?? {});
    renumber();
    return answer(did ?? null, 200);
  }) as unknown as typeof fetch;

  const props: ComponentProps<typeof ShowListsClient> = {
    show: {
      id: 's1',
      name: 'Spring Classic',
      start_date: start,
      end_date: end,
      associations,
      runsUnder: associations.map((a) => a.code).join(' and ') || 'Open',
      rings,
    },
    takenToBe: associations[0]?.code ?? null,
    initial: { divisions: [...held.divisions], events: [...held.events], classes },
    initialTab: 'classes',
    offered: { divisions: [], disciplines: [], left_out: { divisions: [], disciplines: [] }, picked_from: [] },
    initialOrganization: null,
    initialManualNumbers: manual,
  };
  render(
    <AppRouterContext.Provider value={ROUTER}>
      <StepAutosaveProvider>
        <ShowListsClient {...props} />
      </StepAutosaveProvider>
    </AppRouterContext.Provider>,
  );
  return { calls, held };
}

const user = userEvent.setup();
const button = (name: string | RegExp) => screen.getByRole('button', { name }) as HTMLButtonElement;
const tick = (name: string | RegExp) => user.click(screen.getByRole('checkbox', { name }));
const row = (id: string) => document.getElementById(`class-row-${id}`)!;
const shown = () => [...document.querySelectorAll('[id^="class-row-"]')].map((r) => r.id.slice('class-row-'.length));
/** Waits for the associations' lists, which say who gives codes. */
const read = () => screen.findByRole('button', { name: 'Add APHA classes' });
const said = async () => (await screen.findByRole('status')).textContent;
const pick = async (label: string, option: string) => {
  const bar = screen.getByRole('group', { name: 'The selected classes' });
  await user.selectOptions(within(bar).getByRole('combobox', { name: label }), option);
};

beforeEach(() => void refresh.mockReset());

describe('adding a class to a show', () => {
  const offered = [
    standard('Open Halter', 'Open', 'Halter', { class_code: 'OHA' }),
    standard('Youth Halter', 'Youth', 'Halter'),
  ];

  it('has the organization’s ways, over its own classes, and no Class Builder', async () => {
    aShow({ classes: [aClass('c1', 'Open Trail', THU, 1, { code: 'OTR' })], offered });
    await read();
    const panels = ['Add your organization’s classes', 'Add APHA classes', 'Add your own class'];
    expect(panels.map((name) => button(name).getAttribute('aria-expanded'))).toEqual(['false', 'false', 'false']);
    expect(screen.queryByText(/Class Builder|Add Custom Class/)).toBeNull();
  });

  it('opens the first of them on an empty schedule', async () => {
    aShow({ offered });
    await read();
    expect(button('Add your organization’s classes').getAttribute('aria-expanded')).toBe('true');
    expect(button('Add APHA classes').getAttribute('aria-expanded')).toBe('false');
    expect(screen.getByText(/^No classes yet\./)).toBeTruthy();
  });

  it('puts one on the day ticked with a press, and it leaves the list until it is removed', async () => {
    const { calls } = aShow({ offered });
    await user.click(await screen.findByRole('button', { name: 'Add Open Halter, OHA' }));
    expect(await said()).toBe(`Added Open Halter on ${Thu}.`);
    expect(calls).toEqual([
      { method: 'POST', url: '/standard', body: { class_date: THU, class_ids: ['s-Open Halter'] } },
    ]);
    expect(screen.queryByRole('button', { name: 'Add Open Halter, OHA' })).toBeNull();
    expect(shown()).toHaveLength(1);
    // The step's tick and the ones after it go by there being classes.
    expect(refresh).toHaveBeenCalled();

    await user.click(button(/^Remove #1 Open Halter/));
    expect(await screen.findByRole('button', { name: 'Add Open Halter, OHA' })).toBeTruthy();
    expect(shown()).toEqual([]);
  });

  it('brings the division and event the show does not have, and says so', async () => {
    const { calls, held } = aShow({ classes: [aClass('c1', 'Open Trail', THU, 1, { code: 'OTR' })] });
    await user.click(await read());
    // It opens on the divisions the show has.
    expect(screen.queryByRole('button', { name: 'Add Youth Trail, YTR' })).toBeNull();
    await user.selectOptions(screen.getByLabelText('Show division'), 'APHA Divisions Not Added');
    await user.click(button('Add Youth Trail, YTR'));
    expect(await said()).toBe(`Added Youth Trail on ${Thu}. Also added Youth to this show’s divisions.`);
    expect(calls[0]).toMatchObject({ url: '/from-catalog', body: { catalog_ids: ['k-Youth Trail'] } });
    expect(held.divisions.map((d) => d.name)).toContain('Youth');
  });

  it('puts one on every day ticked that does not run it, and on none until one is', async () => {
    const { calls } = aShow({ classes: [aClass('c1', 'Open Trail', FRI, 1, { code: 'OTR' })], offered });
    await user.click(await screen.findByRole('button', { name: 'Add your organization’s classes' }));
    await tick(Thu);
    expect(screen.getByText('Tick at least one of the show’s days above to add classes to.')).toBeTruthy();
    expect(button('Add Open Halter, OHA').disabled).toBe(true);

    await tick(Thu);
    await tick(Fri);
    // One already on another day is listed again only when that is asked.
    await user.click(button('Add APHA classes'));
    expect(screen.queryByRole('button', { name: /^Add Open Trail/ })).toBeNull();
    await tick('Also list the classes already on another day, to run them again');
    await user.click(button(`Add Open Trail, OTR, also on ${Fri}`));
    expect(await said()).toBe(`Added Open Trail on ${Thu}.`);
    await user.click(button('Add Open Halter, OHA'));
    await waitFor(() => expect(calls).toHaveLength(3));
    expect(calls.map((c) => [c.url, c.body!.class_date])).toEqual([
      ['/from-catalog', THU],
      ['/standard', THU],
      ['/standard', FRI],
    ]);
  });

  it('has no days to choose at a show of one', async () => {
    aShow({ offered, start: FRI, end: FRI });
    await user.click(await screen.findByRole('button', { name: 'Add Open Halter, OHA' }));
    expect(await said()).toBe('Added Open Halter.');
    expect(screen.queryByRole('group', { name: 'Add classes to' })).toBeNull();
    expect(screen.queryByText(/already on another day/)).toBeNull();
  });

  it('says why one was refused, and keeps it on the list', async () => {
    aShow({ offered, refuse: { standard: 'Already on the schedule on Thursday, May 6: Open Halter.' } });
    await user.click(await screen.findByRole('button', { name: 'Add Open Halter, OHA' }));
    expect((await screen.findByRole('alert')).textContent).toBe(
      'Already on the schedule on Thursday, May 6: Open Halter.',
    );
    expect(button('Add Open Halter, OHA')).toBeTruthy();
    expect(screen.queryByRole('status')).toBeNull();
  });

  it('says why a show has none of its organization’s, where they are all another’s', async () => {
    aShow({ associations: [], lists: [], left_out: ['APHA', 'AQHA'] });
    expect(
      await screen.findByText(
        'No classes yet. This is an Open show, and your organization’s list has only APHA’s and AQHA’s classes.',
      ),
    ).toBeTruthy();
    expect(screen.getByText(/^To have every new Open show start with some/)).toBeTruthy();
  });

  it('says so where the lists cannot be read, and tries again', async () => {
    const { held } = aShow({ classes: [aClass('c1', 'Open Trail', THU, 1)], offered, failReads: true });
    expect((await screen.findByRole('alert')).textContent).toContain('The classes to add could not be loaded.');
    // One can still be typed.
    expect(button('Add your own class')).toBeTruthy();
    held.failReads = false;
    await user.click(button('Try again'));
    await read();
    expect(screen.queryByRole('alert')).toBeNull();
  });
});

describe('Add your own class', () => {
  const box = (name: string) => screen.getByLabelText(name) as HTMLInputElement;
  const open = async () => {
    await read();
    await user.click(button('Add your own class'));
  };

  it('is one association’s, or open, and goes on each day ticked, where it can be found', async () => {
    const { calls } = aShow({ classes: [aClass('c1', 'Open Trail', THU, 1, { code: 'OTR' })] });
    await open();
    await user.selectOptions(box('Association'), 'Open (no association)');
    await user.selectOptions(box('Event'), 'Costume');
    await user.selectOptions(box('Division'), 'Lead Line');
    expect(box('Class name').value).toBe('Costume Lead Line');
    await tick(Sat);
    await user.click(button('Add'));
    expect(await said()).toBe(`Added “Costume Lead Line” on ${Thu} and ${Sat}.`);
    expect(calls).toEqual([
      {
        method: 'POST',
        url: '/custom',
        body: {
          division: 'Lead Line',
          event: 'Costume',
          class_name: 'Costume Lead Line',
          class_dates: [THU, SAT],
          association_id: null,
          entered_by_qualification: false,
        },
      },
    ]);
    expect(shown()).toHaveLength(3);
  });

  it('says where it went, and that it is short of a code', async () => {
    aShow({ classes: [aClass('c1', 'Open Trail', THU, 1, { code: 'OTR' })] });
    await open();
    await user.selectOptions(box('Association'), 'APHA');
    await user.selectOptions(box('Event'), 'Halter');
    await user.selectOptions(box('Division'), 'Amateur');
    await user.click(button('Add'));
    expect(await said()).toBe(
      `Added “Halter Amateur” on ${Thu}, at the end of the day. APHA’s list has no one class that says the same, so press No code on its row to give it one.`,
    );
    expect(button('No code. Give #2 Halter Amateur its APHA code')).toBeTruthy();
  });

  it('will not run a second class of a name on a day', async () => {
    const { calls } = aShow({ classes: [aClass('c1', 'Halter Amateur', THU, 1)] });
    await open();
    await user.selectOptions(box('Association'), 'APHA');
    await user.selectOptions(box('Event'), 'Halter');
    await user.selectOptions(box('Division'), 'Amateur');
    await tick(Fri);
    await user.click(button('Add'));
    expect((await screen.findByRole('alert')).textContent).toBe(
      `“Halter Amateur” already runs on ${Thu}. Change the name, or untick that day.`,
    );
    expect(calls).toEqual([]);
  });
});

describe('the schedule', () => {
  const DAY = [
    aClass('a', 'Open Trail', THU, 1, { code: 'OTR' }),
    aClass('b', 'Amateur Trail', THU, 2, { division_id: 'd-am' }),
    aClass('c', 'Costume', FRI, 3, { whose: null, division_id: 'd-lead', discipline_id: 'e-costume' }),
  ];

  it('is a table by day, with what each class is in', async () => {
    aShow({ classes: DAY });
    await read();
    expect(shown()).toEqual(['a', 'b', 'c']);
    expect(screen.getAllByRole('region').map((day) => day.getAttribute('aria-label'))).toEqual([Thu, Fri]);
    expect(row('a').textContent).toMatch(/1APHAOTROpen TrailOpen · TrailOpenTrail/);
    expect(row('b').textContent).toContain('No code');
    // An open class has no code to be short of.
    expect(row('c').textContent).toMatch(/3Open—Costume/);
    expect(screen.getByText(/^1 class has no code\./)).toBeTruthy();
    // Nothing to narrow in a list this short.
    expect(screen.queryByRole('searchbox', { name: 'Find on the schedule' })).toBeNull();
  });

  it('has no association or code column at an Open show with no clubs', async () => {
    aShow({ classes: [aClass('a', 'Costume', THU, 1, { whose: null })], associations: [], lists: [] });
    await screen.findByRole('button', { name: 'Add your own class' });
    expect(screen.queryByText('Association')).toBeNull();
    expect(screen.queryByText('Code')).toBeNull();
    await user.click(button('More about #1 Costume'));
    expect(within(row('a')).queryByRole('combobox', { name: 'Association' })).toBeNull();
  });

  it('renames a class on its row, and refuses a name that day has', async () => {
    const { calls } = aShow({ classes: DAY });
    await user.click(button('Rename #1 Open Trail'));
    const box = screen.getByRole('textbox', { name: 'New name for #1 Open Trail' });
    await user.clear(box);
    await user.type(box, 'amateur  trail{Enter}');
    expect(within(row('a')).getByRole('alert').textContent).toBe('“amateur trail” already runs that day.');
    expect(calls).toEqual([]);

    await user.clear(box);
    await user.type(box, 'Costume{Enter}');
    await waitFor(() => expect(screen.queryByRole('textbox', { name: /New name/ })).toBeNull());
    expect(calls).toEqual([{ method: 'PATCH', url: '/a', body: { class_name: 'Costume' } }]);
    expect(button('Rename #1 Costume')).toBeTruthy();
  });

  it('saves a name left open on the way to another tab', async () => {
    const { calls } = aShow({ classes: DAY });
    await user.click(button('Rename #1 Open Trail'));
    await user.type(screen.getByRole('textbox', { name: 'New name for #1 Open Trail' }), ' 2');
    await user.click(screen.getByRole('tab', { name: 'Divisions' }));
    expect(await screen.findByRole('button', { name: 'Rename Amateur' })).toBeTruthy();
    expect(calls).toEqual([{ method: 'PATCH', url: '/a', body: { class_name: 'Open Trail 2' } }]);
  });

  it('puts a refused change back, and says why on its row', async () => {
    aShow({ classes: DAY, refuse: { a: 'Class 1 has a team named with more riders than that.' } });
    await user.click(button('More about #1 Open Trail'));
    const riders = () => within(row('a')).getByRole('combobox', { name: 'Riders' }) as HTMLSelectElement;
    await user.selectOptions(riders(), 'Team of 2');
    expect((await within(row('a')).findByRole('alert')).textContent).toContain('more riders than that');
    expect(riders().value).toBe('');
  });

  it('removes a class at once, and asks first where something goes with it', async () => {
    const { calls } = aShow({
      classes: [DAY[0], { ...DAY[1], entry_count: 3, entry_fee_cents: 2500, judging_system_id: 'j1' }],
    });
    await user.click(button('Remove #2 Amateur Trail'));
    expect(screen.getByText('Remove #2 Amateur Trail? Its 3 entries, fee and judging card go with it.')).toBeTruthy();
    expect(calls).toEqual([]);
    await user.click(button('Yes, remove it'));
    expect(await said()).toBe('Removed #2 Amateur Trail.');
    await user.click(button('Remove #1 Open Trail'));
    await waitFor(() => expect(shown()).toEqual([]));
    expect(calls.map((c) => [c.method, c.url])).toEqual([
      ['DELETE', '/b'],
      ['DELETE', '/a'],
    ]);
  });

  it('marks a class exhibitors must qualify for, whose number then goes to the next', async () => {
    const { calls } = aShow({ classes: DAY });
    await user.click(button('More about #1 Open Trail'));
    await user.click(within(row('a')).getByRole('checkbox', { name: 'Must qualify' }));
    expect(await screen.findByRole('button', { name: 'Rename #1 Amateur Trail' })).toBeTruthy();
    expect(row('a').textContent).toContain('—');
    expect(calls).toEqual([{ method: 'PATCH', url: '/a', body: { entered_by_qualification: true } }]);
  });

  it('changes whose a class is, and gives it a code off that one’s list', async () => {
    const { calls } = aShow({ classes: DAY, associations: [APHA, NSBA], lists: [APHAS_LIST, NSBAS_LIST] });
    await user.click(await screen.findByRole('button', { name: /^No code\. Give #2 Amateur Trail/ }));
    const code = () => within(row('b')).getByRole('combobox', { name: 'APHA code' });
    await user.type(code(), 'ZZZ{Enter}');
    expect(row('b').textContent).toContain('Not a code on APHA’s list, so it is not saved');
    expect(calls).toEqual([]);
    await user.clear(code());
    await user.type(code(), 'ATR{Enter}');
    await waitFor(() => expect(row('b').textContent).toContain('ATR'));
    await waitFor(() => expect(screen.queryByRole('button', { name: /^No code/ })).toBeNull());

    await user.selectOptions(within(row('b')).getByRole('combobox', { name: 'Association' }), 'NSBA');
    await waitFor(() => expect(row('b').textContent).toContain('NSBA'));
    expect(calls.map((c) => c.body)).toEqual([
      { class_ids: ['b'], association_id: APHA.id, association_class_code: 'ATR' },
      { class_ids: ['b'], association_id: NSBA.id },
    ]);
  });

  it('is dragged into order within a day, and numbered to match', async () => {
    const { calls } = aShow({ classes: DAY });
    // The library's keyboard drag: space lifts, an arrow moves, space drops.
    const handle = row('a');
    handle.focus();
    fireEvent.keyDown(handle, { keyCode: 32 });
    fireEvent.keyDown(handle, { keyCode: 40 });
    fireEvent.keyDown(handle, { keyCode: 32 });
    await waitFor(() =>
      expect(calls).toEqual([{ method: 'POST', url: '/reorder', body: { class_ids: ['b', 'a', 'c'] } }]),
    );
    expect(shown()).toEqual(['b', 'a', 'c']);
    expect(button('Rename #1 Amateur Trail')).toBeTruthy();
  });

  it('is narrowed once it is long, and only what is on screen is ticked and changed', async () => {
    const many = Array.from({ length: 12 }, (_, i) =>
      aClass(`m${i}`, `${i % 2 ? 'Amateur' : 'Open'} Trail ${i}`, i < 6 ? THU : FRI, i + 1, {
        division_id: i % 2 ? 'd-am' : 'd-open',
        ...(i === 3 && { code: 'A3' }),
      }),
    );
    const { calls } = aShow({ classes: many });
    await read();
    await user.selectOptions(screen.getByLabelText('Filter by division'), 'Amateur');
    expect(shown()).toEqual(['m1', 'm3', 'm5', 'm7', 'm9', 'm11']);
    expect(screen.getByText('6 of 12 classes')).toBeTruthy();
    expect(screen.getByText('Show every class to drag them into a new running order.')).toBeTruthy();
    const find = screen.getByRole('searchbox', { name: 'Find on the schedule' });
    await user.type(find, 'may 7');
    expect(shown()).toEqual(['m7', 'm9', 'm11']);
    await tick('Select the 3 shown');
    await user.click(button('Remove 3 classes'));
    expect(await said()).toBe('Removed 3 classes.');
    expect(calls).toEqual([{ method: 'POST', url: '/bulk-delete', body: { class_ids: ['m7', 'm9', 'm11'] } }]);
    await user.clear(find);
    await user.type(find, 'a3');
    expect(shown()).toEqual(['m3']);
    await user.selectOptions(screen.getByLabelText('Filter by association'), 'APHA with no code (8)');
    expect(screen.getByText('No class on the schedule matches.')).toBeTruthy();
  });
});

describe('the ticked classes', () => {
  const DAY = [
    aClass('a', 'Open Trail', FRI, 1),
    aClass('b', 'Amateur Trail', FRI, 2, { entry_count: 3 }),
    aClass('c', 'Amateur Trail', SAT, 3),
  ];

  it('run again on another day once asked, a whole day of them at a time', async () => {
    const { calls } = aShow({ classes: DAY });
    await tick(`Select every class on ${Fri}`);
    await pick('Repeat on', Sat);
    expect(
      screen.getByText(`Run the 2 selected classes again on ${Sat}? They stay on the days they are on too.`),
    ).toBeTruthy();
    expect(calls).toEqual([]);
    await user.click(button('Yes, repeat 2'));
    expect(await said()).toBe(`Added 1 class on ${Sat}, at the end of the day. Amateur Trail runs that day already.`);
    expect(calls).toEqual([{ method: 'POST', url: '/repeat', body: { class_ids: ['a', 'b'], class_date: SAT } }]);
    expect(screen.queryByRole('group', { name: 'The selected classes' })).toBeNull();
  });

  it('move to a day, a ring or a number of riders, each asked about, and cancelled', async () => {
    const rings = [
      { id: 'r1', name: 'Main Arena' },
      { id: 'r2', name: 'Covered' },
    ];
    const { calls } = aShow({ classes: DAY, rings });
    expect(screen.getByRole('region', { name: Fri }).textContent).toContain('2 classes · Main Arena: 2');
    await tick('Select #1 Open Trail');
    await pick('Ring', 'Covered');
    await user.click(button('Cancel'));
    expect(calls).toEqual([]);
    await pick('Ring', 'Covered');
    await user.click(button('Yes, move 1'));
    expect(await said()).toBe('Moved 1 class to Covered.');
    expect(row('a').textContent).toContain('Covered');

    await tick('Select #1 Open Trail');
    await pick('Riders', 'Team of 2');
    await user.click(button('Yes, change 1'));
    expect(await said()).toBe('Riders is Team of 2 on 1 class.');
    await tick('Select #1 Open Trail');
    await pick('Move to', Thu);
    await user.click(button('Yes, move 1'));
    expect(await said()).toBe(`Moved 1 class to ${Thu}.`);
    expect(calls.map((c) => c.url)).toEqual(['/ring', '/team-size', '/day']);
  });

  it('stay ticked when a change is refused, so that pressing again is the retry', async () => {
    aShow({ classes: DAY, refuse: { day: 'One class of a name runs a day.' } });
    await tick('Select #2 Amateur Trail');
    await pick('Move to', Sat);
    await user.click(button('Yes, move 1'));
    expect((await screen.findByRole('alert')).textContent).toBe('One class of a name runs a day.');
    expect(screen.getByRole('group', { name: 'The selected classes' })).toBeTruthy();
  }, 10000);

  it('are given to an association together, and what that did is said', async () => {
    const { calls } = aShow({ classes: DAY.slice(0, 1).map((c) => ({ ...c, ...of(null) })) });
    await read();
    await tick('Select #1 Open Trail');
    await pick('Association', 'APHA');
    expect(
      screen.getByText(
        'Make the selected class APHA’s? It moves to APHA’s divisions and events of the same names, with its code off APHA’s list.',
      ),
    ).toBeTruthy();
    await user.click(button('Yes, change 1'));
    expect(await said()).toBe(
      '1 class is APHA’s now. APHA’s list has no one class that says the same as it, so press No code on a row to give it one.',
    );
    expect(calls[0].body).toEqual({ class_ids: ['a'], association_id: APHA.id });
  });

  it('are not removed together where any has entries, nor without asking where any has a fee', async () => {
    const { calls } = aShow({
      classes: [...DAY.slice(1), aClass('d', 'Pole Bending', SAT, 4, { entry_fee_cents: 500 })],
    });
    await tick('Select every class');
    expect(button('Remove 3 classes').disabled).toBe(true);
    expect(screen.getByText(/^1 of them has entries, so untick it/)).toBeTruthy();
    await tick(`Select every class on ${Fri}`);
    await user.click(button('Remove 2 classes'));
    expect(
      screen.getByText('Remove 2 classes? 1 of them has a fee, a judging card or a pattern set, which go with them.'),
    ).toBeTruthy();
    expect(calls).toEqual([]);
    await user.click(button('Yes, remove 2'));
    expect(await said()).toBe('Removed 2 classes.');
  });
});

describe('who numbers the classes', () => {
  const PRINTED = [
    aClass('a', 'Bareback', THU, 1, { class_number: '108' }),
    aClass('b', 'Snaffle Bit', FRI, 2, { class_number: '39' }),
    aClass('c', 'Western Pleasure', FRI, 3, { class_number: '5N' }),
    aClass('d', 'Grand & Reserve Mares', FRI, 4, { class_number: '', entered_by_qualification: true }),
  ];
  const system = () => screen.getByRole('radio', { name: /^System-generated class numbers/ }) as HTMLInputElement;
  const manual = () => screen.getByRole('radio', { name: /^Assign class numbers manually/ }) as HTMLInputElement;
  const number = (name: string) => screen.getByRole('textbox', { name: `Class number — ${name}` }) as HTMLInputElement;

  it('is a choice in the owner’s words, with the show’s own one picked', () => {
    aShow({ classes: PRINTED, manual: true });
    expect(manual().checked).toBe(true);
    const group = screen.getByRole('group', { name: 'Class numbers' });
    expect(group.textContent).toContain(
      'GaitDesk will automatically number your classes sequentially as you create them or reorder them. Grand/Reserve classes will never receive a number',
    );
    expect(group.textContent).toContain('You choose class numbers and enter them accordingly, or leave some/all blank');
    expect(screen.getByText(/changes its place in the running order, not its number\.$/)).toBeTruthy();
  });

  it('refuses a number another class has, on the row, without sending it', async () => {
    const { calls } = aShow({ classes: PRINTED, manual: true });
    await user.clear(number('Bareback'));
    await user.type(number('Bareback'), '5n{Enter}');
    expect(within(row('a')).getByRole('alert').textContent).toBe(
      '#5n is already Western Pleasure (May 7). Pick another number, or leave it blank.',
    );
    expect(number('Bareback').value).toBe('108');
    expect(calls).toEqual([]);

    await user.clear(number('Bareback'));
    await user.type(number('Bareback'), '38A{Enter}');
    await user.clear(number('Snaffle Bit'));
    await user.tab();
    await waitFor(() => expect(calls.map((c) => c.body)).toEqual([{ class_number: '38A' }, { class_number: '' }]));
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('points out a number two classes have', () => {
    aShow({ classes: [...PRINTED, aClass('e', 'Bareback 2', THU, 5, { class_number: '39' })], manual: true });
    expect(screen.getByText(/^More than one class has #39\./)).toBeTruthy();
    expect(number('Snaffle Bit').getAttribute('aria-invalid')).toBe('true');
    expect(number('Bareback').getAttribute('aria-invalid')).toBeNull();
  });

  it('goes back to GaitDesk once asked, saying how many change', async () => {
    const { calls } = aShow({ classes: PRINTED, manual: true });
    await user.click(system());
    const asked = screen.getByRole('group', { name: 'Confirm switching to system-generated class numbers' });
    expect(asked.textContent).toContain('3 classes will get a new number');
    expect(calls).toEqual([]);
    await user.click(within(asked).getByRole('button', { name: 'Yes, renumber 3' }));
    await waitFor(() => expect(button('Rename #1 Bareback')).toBeTruthy());
    expect(system().checked).toBe(true);
    expect(calls).toEqual([{ method: 'PUT', url: '/numbering', body: { class_numbers_as_printed: false } }]);
    expect(screen.queryByRole('textbox', { name: /^Class number/ })).toBeNull();
  });

  it('goes to the office without asking, and changes none', async () => {
    const { calls } = aShow({ classes: [aClass('a', 'Halter', THU, 1)] });
    await user.click(manual());
    await waitFor(() => expect(number('Halter').value).toBe('1'));
    expect(calls).toHaveLength(1);
  });
});

describe('what Step 1 left behind', () => {
  it('is moved a day at a time, where the show no longer runs that day', async () => {
    const { calls } = aShow({
      classes: [aClass('a', 'Open Trail', '2027-05-01', 1), aClass('b', 'Amateur Trail', '2027-05-01', 2)],
    });
    const notice = screen.getByRole('alert');
    expect(notice.textContent).toContain('2 classes are not on a show day');
    expect(notice.textContent).toContain(`The show now runs ${Thu} to ${Sat}.`);
    await user.selectOptions(within(notice).getByRole('combobox', { name: 'Move 2 classes from Sat, May 1' }), Fri);
    expect(await said()).toBe(`Moved 2 classes to ${Fri}.`);
    expect(calls).toEqual([{ method: 'POST', url: '/day', body: { class_ids: ['a', 'b'], class_date: FRI } }]);
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('is given to another, where it is an association’s the show dropped', async () => {
    const { calls } = aShow({ classes: [aClass('a', 'Open Trail', THU, 1, { whose: NSBA })] });
    const notice = screen.getByRole('alert');
    expect(notice.textContent).toContain('1 class is still NSBA’s');
    expect(row('a').textContent).toContain('Not on this show now');
    const box = within(notice).getByRole('combobox', { name: 'Whose the 1 class left from NSBA is now' });
    expect([...(box as HTMLSelectElement).options].map((o) => o.text)).toEqual([
      'Pick an association…',
      'APHA',
      'Open (no association)',
    ]);
    await user.selectOptions(box, 'Open (no association)');
    expect(await said()).toBe('1 class is open now, with no association code.');
    expect(calls[0].body).toEqual({ class_ids: ['a'], association_id: null });
  });
});
