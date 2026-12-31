// Globals are imported rather than declared ambiently: see `safe-next.test.ts`.
import { beforeEach, describe, expect, it } from '@jest/globals';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import type { AssociationOption } from './AssociationSelect';
import ShowAssociationsQuestion from './ShowAssociationsQuestion';

// The global `jest`, whose mocks are hoisted above the imports: see
// `lib/show-companies.test.ts`.
declare const jest: typeof import('@jest/globals').jest;

/** What a show is put on for, on its Step 1 (the owner's request, 2026-12-29). */

const association = (code: string, association_type: AssociationOption['association_type']): AssociationOption => ({
  id: `a-${code.toLowerCase()}`,
  code,
  name: `${code} in full`,
  association_type,
});
const OPTIONS = [
  association('APHA', 'breed'),
  association('AQHA', 'breed'),
  association('NRHA', 'club'),
  association('NSBA', 'club'),
];
const box = (code: string) => screen.getByRole<HTMLInputElement>('checkbox', { name: `${code} — ${code} in full` });
const said = () => document.body.textContent;

let picked: string[] = [];
function Page({ showId, start = [] }: { showId?: string; start?: string[] }) {
  const [now, setNow] = useState(start);
  picked = now;
  return (
    <ShowAssociationsQuestion options={OPTIONS} picked={now} onChange={setNow} hint="A hint." showId={showId}>
      <p>Its own answers.</p>
    </ShowAssociationsQuestion>
  );
}

const sent: { url: string; body: unknown }[] = [];
let answer = { ok: true, body: {} as unknown };
beforeEach(() => {
  sent.length = 0;
  answer = { ok: true, body: {} };
  global.fetch = jest.fn(async (url: unknown, init?: unknown) => {
    sent.push({ url: String(url), body: JSON.parse((init as { body: string }).body) });
    return { ok: answer.ok, status: answer.ok ? 201 : 422, json: async () => answer.body } as Response;
  }) as unknown as typeof fetch;
});

describe('what type of Breed/Club show this is', () => {
  it('takes as many breed associations and clubs as apply, in the order they are listed', async () => {
    render(<Page />);
    expect(said()).toContain('What type of Breed/Club show is this?');
    expect(said()).toContain('Check all that apply. A hint. With no breed association checked, it is an Open show.');
    expect(within(screen.getByRole('group', { name: 'Breed Associations' })).getAllByRole('checkbox')).toHaveLength(2);
    expect(within(screen.getByRole('group', { name: 'Clubs' })).getAllByRole('checkbox')).toHaveLength(2);

    await userEvent.click(box('NSBA'));
    await userEvent.click(box('AQHA'));
    await userEvent.click(box('APHA'));
    expect(picked).toEqual(['a-apha', 'a-aqha', 'a-nsba']);
    await userEvent.click(box('AQHA'));
    expect(picked).toEqual(['a-apha', 'a-nsba']);
  });

  it("says where a club's fee and classes are set, and offers to go there once there is a show", async () => {
    const { unmount } = render(<Page start={['a-apha']} />);
    expect(said()).not.toContain('Club Fees & Classes');
    await userEvent.click(box('NSBA'));
    expect(said()).toContain('What NSBA charges, and the classes it approves, are set on the Club Fees & Classes step');
    await userEvent.click(box('NRHA'));
    expect(said()).toContain('What NRHA and NSBA charge, and the classes they approve, are set on the');
    expect(screen.queryByRole('button', { name: 'Club Fees & Classes' })).toBeNull();
    unmount();

    render(<Page start={['a-nsba']} showId="s1" />);
    expect(screen.queryByRole('button', { name: 'Club Fees & Classes' })).not.toBeNull();
  });
});

describe('a club that is not listed', () => {
  const button = (name: RegExp) => screen.getByRole<HTMLButtonElement>('button', { name });
  const ask = () => userEvent.click(button(/Request a club/));

  it('is asked of GaitDesk, for the show it came up on', async () => {
    render(<Page showId="s1" />);
    await ask();
    expect(button(/Send request/).disabled).toBe(true);
    await userEvent.type(screen.getByLabelText('Club name *'), ' Lake Country Club ');
    await userEvent.type(screen.getByLabelText(/^Notes \(optional\)/), 'lakecountry.example');
    await userEvent.click(button(/Send request/));
    expect(sent).toEqual([
      {
        url: '/api/sanctioned-association-requests',
        body: { requested_name: 'Lake Country Club', show_id: 's1', notes: 'lakecountry.example' },
      },
    ]);
    expect(screen.getByRole('status').textContent).toContain('You asked GaitDesk to add Lake Country Club.');
  });

  it('keeps what was typed when it could not be sent, and says why', async () => {
    render(<Page />);
    await ask();
    await userEvent.type(screen.getByLabelText('Club name *'), 'NSBA');
    answer = { ok: false, body: { detail: 'NSBA is already on the list.' } };
    await userEvent.click(button(/Send request/));
    expect(sent[0].body).toEqual({ requested_name: 'NSBA', show_id: null, notes: null });
    expect(screen.getByRole('alert').textContent).toBe('NSBA is already on the list.');
    expect(screen.getByLabelText<HTMLInputElement>('Club name *').value).toBe('NSBA');
  });
});
