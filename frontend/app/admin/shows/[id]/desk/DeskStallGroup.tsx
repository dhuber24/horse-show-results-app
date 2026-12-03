'use client';

import { useState } from 'react';
import { moveMember } from '@/lib/stall-groups';
import { COLORS } from './types';
import type { Desk, DeskExhibitor, DeskStallGroup as Group } from './types';

type Run = (key: string, fn: () => Promise<Response>, fallback: string) => Promise<boolean>;

const PAYS = { leader: 'Leader pays', each: 'Each pays' } as const;
const SMALL = 'text-xs px-2 py-1 rounded border disabled:opacity-50';

function send(url: string, method: 'POST' | 'PUT' | 'PATCH' | 'DELETE', body?: unknown) {
  return fetch(url, {
    method,
    headers: body === undefined ? undefined : { 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}

/**
 * The exhibitor's stalling group at the desk (migration 216), where the show
 * takes groups.
 *
 * The office changes any group at any time — past the exhibitors' close date,
 * without an invite: puts this exhibitor in a group or starts one round them,
 * adds anybody on the roster, takes a member out, makes one the leader, sets
 * the stall order, renames it, changes who pays, or breaks it up. Every change
 * reloads the desk. Stalls stay on whoever's bill they are on throughout; the
 * group only decides what the stall checks count together.
 */
export default function DeskStallGroup({
  showId,
  desk,
  exhibitor,
  busy,
  run,
}: {
  showId: string;
  desk: Desk;
  exhibitor: DeskExhibitor;
  busy: Set<string>;
  run: Run;
}) {
  const groups = desk.stall_groups ?? [];
  const group = groups.find((g) => g.members.some((m) => m.exhibitor_id === exhibitor.exhibitor_id)) ?? null;
  // Signed up or added at the desk, and not cancelled — `teams.at_show`.
  const onRoster = Boolean(exhibitor.show_entry_id) && !exhibitor.cancelled_at;
  if (!desk.stall_groups_enabled || (!group && !onRoster)) return null;

  const base = `/api/shows/${showId}/desk/stall-groups`;
  const pending = busy.has('stall-group');
  const act = (fn: () => Promise<Response>, fallback: string) => run('stall-group', fn, fallback);

  return (
    <div
      className="mt-3 rounded border px-3 py-2 text-sm space-y-2"
      style={{ borderColor: COLORS.borderSoft, backgroundColor: COLORS.surfaceSoft, color: COLORS.text }}
    >
      <p className="text-xs font-semibold uppercase tracking-wide" style={{ color: COLORS.muted }}>
        Stalling group
      </p>
      {group ? (
        <GroupView
          base={base}
          group={group}
          desk={desk}
          exhibitorId={exhibitor.exhibitor_id}
          pending={pending}
          act={act}
        />
      ) : (
        <NotInGroup base={base} groups={groups} exhibitor={exhibitor} pending={pending} act={act} />
      )}
    </div>
  );
}

type Act = (fn: () => Promise<Response>, fallback: string) => Promise<boolean>;

function GroupView({
  base,
  group,
  desk,
  exhibitorId,
  pending,
  act,
}: {
  base: string;
  group: Group;
  desk: Desk;
  exhibitorId: string;
  pending: boolean;
  act: Act;
}) {
  const [editing, setEditing] = useState(false);
  const [confirmBreakUp, setConfirmBreakUp] = useState(false);
  const [adding, setAdding] = useState('');
  const url = `${base}/${group.id}`;
  const ids = group.members.map((m) => m.exhibitor_id);
  const inGroup = new Set(ids);
  const groupOf = new Map(
    (desk.stall_groups ?? []).flatMap((g) => g.members.map((m) => [m.exhibitor_id, g.name] as const)),
  );
  const addable = desk.exhibitors.filter(
    (e) => Boolean(e.show_entry_id) && !e.cancelled_at && !inGroup.has(e.exhibitor_id),
  );

  if (editing) {
    return <EditGroup group={group} url={url} pending={pending} act={act} onDone={() => setEditing(false)} />;
  }

  return (
    <>
      <p>
        <strong>{group.name}</strong>
        <span style={{ color: COLORS.muted }}>
          {' · '}
          {PAYS[group.pays]}
          {' · '}
          {group.members.length} {group.members.length === 1 ? 'member' : 'members'}
          {group.open_invites > 0 &&
            ` · ${group.open_invites} ${group.open_invites === 1 ? 'invite' : 'invites'} not answered`}
        </span>
      </p>
      {group.notes && (
        <p className="text-xs whitespace-pre-wrap" style={{ color: COLORS.muted }}>
          Notes: {group.notes}
        </p>
      )}
      <ol className="space-y-1">
        {group.members.map((m, i) => (
          <li key={m.exhibitor_id} className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <span className="tabular-nums text-xs w-4" style={{ color: COLORS.muted }}>
              {i + 1}.
            </span>
            <span style={{ fontWeight: m.exhibitor_id === exhibitorId ? 600 : 400 }}>{m.name}</span>
            {m.is_leader && (
              <span className="text-xs" style={{ color: COLORS.accent }}>
                Leader
              </span>
            )}
            {!m.at_show && (
              <span className="text-xs" style={{ color: 'var(--warning)' }}>
                not signed up
              </span>
            )}
            <span className="flex gap-1 ml-auto">
              <button
                type="button"
                className={SMALL}
                style={{ borderColor: COLORS.border }}
                disabled={pending || i === 0}
                aria-label={`Move ${m.name} up`}
                onClick={() =>
                  act(
                    () => send(`${url}/order`, 'PUT', { exhibitor_ids: moveMember(ids, m.exhibitor_id, -1) }),
                    'Could not change the stall order.',
                  )
                }
              >
                ↑
              </button>
              <button
                type="button"
                className={SMALL}
                style={{ borderColor: COLORS.border }}
                disabled={pending || i === ids.length - 1}
                aria-label={`Move ${m.name} down`}
                onClick={() =>
                  act(
                    () => send(`${url}/order`, 'PUT', { exhibitor_ids: moveMember(ids, m.exhibitor_id, 1) }),
                    'Could not change the stall order.',
                  )
                }
              >
                ↓
              </button>
              {!m.is_leader && (
                <button
                  type="button"
                  className={SMALL}
                  style={{ borderColor: COLORS.border, color: COLORS.accent }}
                  disabled={pending}
                  onClick={() =>
                    act(
                      () => send(`${url}/leader`, 'PUT', { exhibitor_id: m.exhibitor_id }),
                      'Could not change the leader.',
                    )
                  }
                >
                  Make leader
                </button>
              )}
              <button
                type="button"
                className={SMALL}
                style={{ borderColor: COLORS.border, color: 'var(--error)' }}
                disabled={pending}
                title="Their stalls stay booked on their own bill."
                onClick={() =>
                  act(
                    () => send(`${url}/members/${m.exhibitor_id}`, 'DELETE'),
                    `Could not take ${m.name} out of the group.`,
                  )
                }
              >
                Take out
              </button>
            </span>
          </li>
        ))}
      </ol>

      {addable.length > 0 && (
        <div className="flex flex-wrap items-center gap-2">
          <select
            value={adding}
            onChange={(e) => setAdding(e.target.value)}
            aria-label={`Add somebody to ${group.name}`}
            className="text-sm border rounded px-2 py-1"
            style={{ borderColor: COLORS.border, backgroundColor: COLORS.surface }}
          >
            <option value="">Add somebody to the group…</option>
            {addable.map((e) => (
              <option key={e.exhibitor_id} value={e.exhibitor_id}>
                {e.exhibitor_name}
                {groupOf.has(e.exhibitor_id) ? ` (in ${groupOf.get(e.exhibitor_id)})` : ''}
              </option>
            ))}
          </select>
          <button
            type="button"
            className={SMALL}
            style={{ borderColor: COLORS.accent, color: COLORS.accent }}
            disabled={pending || !adding}
            onClick={async () => {
              if (await act(() => send(`${url}/members/${adding}`, 'PUT'), 'Could not add them to the group.')) {
                setAdding('');
              }
            }}
          >
            Add
          </button>
        </div>
      )}

      <div className="flex flex-wrap gap-2 text-xs">
        <button
          type="button"
          className="hover:underline"
          style={{ color: COLORS.accent }}
          disabled={pending}
          onClick={() => setEditing(true)}
        >
          Edit name, notes or who pays
        </button>
        {confirmBreakUp ? (
          <span className="flex flex-wrap items-center gap-2">
            <span>Break up {group.name}? Everyone&rsquo;s stalls stay on their own bills.</span>
            <button
              type="button"
              className={SMALL}
              style={{ borderColor: 'var(--error)', color: 'var(--error)' }}
              disabled={pending}
              onClick={() => act(() => send(url, 'DELETE'), 'Could not break up the group.')}
            >
              Break it up
            </button>
            <button
              type="button"
              className={SMALL}
              style={{ borderColor: COLORS.border }}
              onClick={() => setConfirmBreakUp(false)}
            >
              Keep it
            </button>
          </span>
        ) : (
          <button
            type="button"
            className="hover:underline"
            style={{ color: 'var(--error)' }}
            disabled={pending}
            onClick={() => setConfirmBreakUp(true)}
          >
            Break up the group
          </button>
        )}
      </div>
    </>
  );
}

function PaysPicker({ value, onChange }: { value: Group['pays']; onChange: (v: Group['pays']) => void }) {
  return (
    <select
      value={value}
      onChange={(e) => onChange(e.target.value as Group['pays'])}
      aria-label="Who pays for the stalls"
      className="text-sm border rounded px-2 py-1"
      style={{ borderColor: COLORS.border, backgroundColor: COLORS.surface }}
    >
      <option value="each">Each member pays for their own stalls</option>
      <option value="leader">The leader pays for everyone&rsquo;s stalls</option>
    </select>
  );
}

function EditGroup({
  group,
  url,
  pending,
  act,
  onDone,
}: {
  group: Group;
  url: string;
  pending: boolean;
  act: Act;
  onDone: () => void;
}) {
  const [name, setName] = useState(group.name);
  const [notes, setNotes] = useState(group.notes ?? '');
  const [pays, setPays] = useState(group.pays);
  return (
    <div className="space-y-2">
      <input
        value={name}
        onChange={(e) => setName(e.target.value)}
        maxLength={80}
        aria-label="Group name"
        className="w-full text-sm border rounded px-2 py-1"
        style={{ borderColor: COLORS.border, backgroundColor: COLORS.surface }}
      />
      <PaysPicker value={pays} onChange={setPays} />
      <textarea
        value={notes}
        onChange={(e) => setNotes(e.target.value)}
        rows={2}
        maxLength={2000}
        aria-label="Notes for the stalling coordinator"
        placeholder="Notes for the stalling coordinator"
        className="w-full text-sm border rounded px-2 py-1"
        style={{ borderColor: COLORS.border, backgroundColor: COLORS.surface }}
      />
      <div className="flex gap-2">
        <button
          type="button"
          className={SMALL}
          style={{ borderColor: COLORS.accent, backgroundColor: COLORS.accent, color: 'white' }}
          disabled={pending || !name.trim()}
          onClick={async () => {
            const saved = await act(
              () => send(url, 'PATCH', { name: name.trim(), notes: notes.trim() || null, pays }),
              'Could not save the group.',
            );
            if (saved) onDone();
          }}
        >
          Save group
        </button>
        <button type="button" className={SMALL} style={{ borderColor: COLORS.border }} onClick={onDone}>
          Cancel
        </button>
      </div>
    </div>
  );
}

function NotInGroup({
  base,
  groups,
  exhibitor,
  pending,
  act,
}: {
  base: string;
  groups: Group[];
  exhibitor: DeskExhibitor;
  pending: boolean;
  act: Act;
}) {
  const [joining, setJoining] = useState('');
  const [starting, setStarting] = useState(false);
  const [name, setName] = useState('');
  const [pays, setPays] = useState<Group['pays']>('each');

  return (
    <>
      <p style={{ color: COLORS.muted }}>Not in a group.</p>
      {groups.length > 0 && (
        <div className="flex flex-wrap items-center gap-2">
          <select
            value={joining}
            onChange={(e) => setJoining(e.target.value)}
            aria-label={`Put ${exhibitor.exhibitor_name} in a group`}
            className="text-sm border rounded px-2 py-1"
            style={{ borderColor: COLORS.border, backgroundColor: COLORS.surface }}
          >
            <option value="">Put them in a group…</option>
            {groups.map((g) => (
              <option key={g.id} value={g.id}>
                {g.name}
              </option>
            ))}
          </select>
          <button
            type="button"
            className={SMALL}
            style={{ borderColor: COLORS.accent, color: COLORS.accent }}
            disabled={pending || !joining}
            onClick={() =>
              act(
                () => send(`${base}/${joining}/members/${exhibitor.exhibitor_id}`, 'PUT'),
                'Could not put them in that group.',
              )
            }
          >
            Add
          </button>
        </div>
      )}
      {starting ? (
        <div className="space-y-2">
          <input
            value={name}
            onChange={(e) => setName(e.target.value)}
            maxLength={80}
            aria-label="New group's name"
            placeholder="Group name, e.g. Smith Barn"
            className="w-full text-sm border rounded px-2 py-1"
            style={{ borderColor: COLORS.border, backgroundColor: COLORS.surface }}
          />
          <PaysPicker value={pays} onChange={setPays} />
          <div className="flex gap-2">
            <button
              type="button"
              className={SMALL}
              style={{ borderColor: COLORS.accent, backgroundColor: COLORS.accent, color: 'white' }}
              disabled={pending || !name.trim()}
              onClick={() =>
                act(
                  () => send(base, 'POST', { name: name.trim(), pays, exhibitor_id: exhibitor.exhibitor_id }),
                  'Could not start the group.',
                )
              }
            >
              Start group, led by {exhibitor.exhibitor_name}
            </button>
            <button type="button" className={SMALL} style={{ borderColor: COLORS.border }} onClick={() => setStarting(false)}>
              Cancel
            </button>
          </div>
        </div>
      ) : (
        <button
          type="button"
          className="text-xs hover:underline"
          style={{ color: COLORS.accent }}
          disabled={pending}
          onClick={() => setStarting(true)}
        >
          Start a group with them as leader
        </button>
      )}
    </>
  );
}
