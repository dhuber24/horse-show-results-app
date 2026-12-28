// Globals are imported rather than declared ambiently: see `safe-next.test.ts`.
import { beforeEach, describe, expect, it, jest } from '@jest/globals';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

import ClassListEditor, { fileSaid, filterListed, type ListedClass } from './ClassListEditor';

/** Correcting an association's class list by hand (migration 249). */

const listed = (id: string, code: string | null, name: string, more: Partial<ListedClass> = {}): ListedClass => ({
  id,
  code,
  name,
  division: 'Amateur',
  notes: null,
  by_hand: false,
  edited_by_name: null,
  was: null,
  ...more,
});

let rows: ListedClass[];
let shows: { show_id: string; show_name: string; start_date: string | null; class_count: number }[];
let refusal: string | null;
let sent: { url: string; method: string; body: unknown }[];

const answer = (json: unknown, status = 200) => ({ ok: status < 400, status, json: async () => json }) as Response;

beforeEach(() => {
  rows = [listed('1', 'ATI', 'A Trail'), listed('2', 'AR1', 'A Reining'), listed('3', 'YT1', 'Y Trail', { division: 'Youth' })];
  shows = [];
  refusal = null;
  sent = [];
  global.fetch = jest.fn(async (input: unknown, init?: RequestInit) => {
    const url = String(input);
    const method = init?.method ?? 'GET';
    if (method === 'GET') {
      return url.endsWith('/uses') ? answer({ shows, organization_count: 0 }) : answer(rows);
    }
    const body = init?.body ? JSON.parse(String(init.body)) : null;
    sent.push({ url, method, body });
    if (refusal) return answer({ detail: refusal }, 409);
    if (method === 'DELETE') {
      rows = rows.filter((r) => !url.endsWith(`/${r.id}`));
      return { ok: true, status: 204, json: async () => { throw new Error('empty'); } } as unknown as Response;
    }
    const row = listed('9', body.code, body.name, { division: body.division, by_hand: true, edited_by_name: 'Pat' });
    rows = [...rows.filter((r) => !url.endsWith(`/${r.id}`)), row];
    return answer({ row, show_classes_updated: body.update_shows ? 2 : 0, organization_classes_updated: 0 });
  }) as unknown as typeof fetch;
});

const setup = async () => {
  const onChanged = jest.fn();
  render(<ClassListEditor associationId="apha" association="APHA" onChanged={onChanged} />);
  await screen.findByText('A Trail');
  return { user: userEvent.setup(), onChanged };
};

const retype = async (user: ReturnType<typeof userEvent.setup>, label: string, text: string) => {
  const box = screen.getByLabelText(label);
  await user.clear(box);
  await user.type(box, text);
};

describe('ClassListEditor', () => {
  it('corrects a code, and the shows carrying it unless unticked', async () => {
    shows = [{ show_id: 's', show_name: 'Spring Paint', start_date: null, class_count: 2 }];
    const { user, onChanged } = await setup();
    await user.click(screen.getByRole('button', { name: 'Edit ATI A Trail' }));
    expect(screen.queryByRole('checkbox')).toBeNull();
    await retype(user, 'Class code', 'AT1');
    expect(await screen.findByRole('checkbox', { name: /ATI on 2 classes at this show: Spring Paint/ })).toHaveProperty('checked', true);
    await user.click(screen.getByRole('button', { name: 'Save' }));
    expect((await screen.findByRole('status')).textContent).toBe('Saved AT1 A Trail. Also corrected 2 show classes.');
    expect(sent).toEqual([
      {
        url: '/api/admin/standard-classes/apha/classes/1',
        method: 'PUT',
        body: { code: 'AT1', name: 'A Trail', division: 'Amateur', update_shows: true },
      },
    ]);
    expect(onChanged).toHaveBeenCalledTimes(1);
  });

  it('leaves the shows alone when the box is unticked', async () => {
    shows = [{ show_id: 's', show_name: 'Spring Paint', start_date: null, class_count: 2 }];
    const { user } = await setup();
    await user.click(screen.getByRole('button', { name: 'Edit ATI A Trail' }));
    await retype(user, 'Class code', 'AT1');
    await user.click(await screen.findByRole('checkbox'));
    await user.click(screen.getByRole('button', { name: 'Save' }));
    await screen.findByRole('status');
    expect(sent[0].body).toMatchObject({ update_shows: false });
  });

  it('keeps what was typed when the code is taken', async () => {
    refusal = 'AR1 is already A Reining (Amateur).';
    const { user } = await setup();
    await user.click(screen.getByRole('button', { name: 'Edit ATI A Trail' }));
    await retype(user, 'Class code', 'AR1');
    await waitFor(() => expect(screen.getByRole('button', { name: 'Save' })).toHaveProperty('disabled', false));
    await user.click(screen.getByRole('button', { name: 'Save' }));
    expect((await screen.findByRole('alert')).textContent).toBe(refusal);
    expect(screen.getByLabelText('Class code')).toHaveProperty('value', 'AR1');
  });

  it('adds a class the reader missed', async () => {
    const { user } = await setup();
    await user.click(screen.getByRole('button', { name: '+ Add a class' }));
    await retype(user, 'Class code', 'AT6');
    await retype(user, 'Class name', 'A Masters Trail');
    await retype(user, 'Division', 'Amateur');
    await user.click(screen.getByRole('button', { name: 'Add to APHA’s list' }));
    expect((await screen.findByRole('status')).textContent).toBe('Added AT6 A Masters Trail.');
    expect(sent[0]).toMatchObject({ method: 'POST', body: { code: 'AT6', name: 'A Masters Trail', division: 'Amateur' } });
  });

  it('takes a class off only once it is confirmed', async () => {
    const { user } = await setup();
    await user.click(screen.getByRole('button', { name: 'Remove AR1 A Reining' }));
    expect(sent).toEqual([]);
    await user.click(screen.getByRole('button', { name: 'Remove' }));
    await screen.findByText('Took AR1 A Reining off the list.');
    expect(within(screen.getByRole('list')).queryByText('A Reining')).toBeNull();
  });

  it('has no code box on a list without codes', async () => {
    rows = [listed('1', null, 'A Trail')];
    const { user } = await setup();
    await user.click(screen.getByRole('button', { name: 'Edit A Trail' }));
    expect(screen.queryByLabelText('Class code')).toBeNull();
  });
});

it('finds a class by its code or its name, within a division', () => {
  expect(filterListed(rows, 'trail', '').map((r) => r.id)).toEqual(['1', '3']);
  expect(filterListed(rows, 'yt1', '').map((r) => r.id)).toEqual(['3']);
  expect(filterListed(rows, 'trail', 'Youth').map((r) => r.id)).toEqual(['3']);
});

it('says only what the correction changed', () => {
  expect(fileSaid(listed('1', 'AT1', 'A Trail', { was: { code: 'ATI', name: 'A Trail', division: 'Amateur' } }))).toBe('code ATI');
  expect(fileSaid(listed('1', 'AT1', 'A Trail'))).toBeNull();
});
