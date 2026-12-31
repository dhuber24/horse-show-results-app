'use client';

import { useState } from 'react';
import { classIs, givenTo } from '@/lib/class-whose';
import { classCount } from '@/lib/company-classes';
import { formatClassDate } from '@/lib/results-filter';
import { messageOf, saveJson } from '@/lib/save-json';
import { byDay, type ShowClass } from '@/lib/show-schedule';
import { OPEN, whoseOption, type OnShow, type Whose } from '@/lib/whose';
import type { Said } from './ClassSchedule';
import type { ShowLists } from './show-list-store';

const select = 'rounded border px-2 py-1 text-xs disabled:opacity-50';
const field = { borderColor: 'var(--border)', backgroundColor: 'var(--surface)', color: 'var(--foreground)' };

function Warning({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div
      className="space-y-2 rounded border px-3 py-3 text-xs"
      style={{ borderColor: 'var(--warning-border)', backgroundColor: 'var(--warning-bg)', color: 'var(--text-deep)' }}
      role="alert"
    >
      <p className="text-sm font-semibold">{title}</p>
      {children}
    </div>
  );
}

/**
 * What Step 1 left behind on the schedule, at the top of the tab, with the one control
 * that settles each.
 *
 * * **Classes on a day the show no longer runs.** Moving a show's dates moves none of its
 *   classes, and each is refused every other change until it is on one of the show's days.
 *   A day's are moved together, to the end of the day picked.
 * * **Classes of an association the show no longer runs under**, which keep its divisions,
 *   events and codes until somebody says whose they are.
 */
export default function ClassWarnings({
  showId,
  associations,
  dates,
  classes,
  givesCodes,
  reload,
}: {
  showId: string;
  associations: OnShow[];
  dates: string[];
  classes: ShowClass[];
  givesCodes: ReadonlySet<string>;
  reload: () => Promise<ShowLists | null>;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [said, setSaid] = useState<Said | null>(null);

  const strayDays = byDay(classes.filter((c) => !dates.includes(c.class_date)));
  const strays = strayDays.reduce((n, [, its]) => n + its.length, 0);
  const choices: Whose[] = [...associations, OPEN];
  const left = new Map<string, ShowClass[]>();
  for (const c of classes) {
    if (choices.some((o) => o.id === (c.association_id ?? null))) continue;
    const code = c.association_code ?? 'another association';
    left.set(code, [...(left.get(code) ?? []), c]);
  }

  async function send(path: string, body: object, fallback: string, did: (now: ShowClass[]) => Said) {
    setBusy(true);
    setError(null);
    setSaid(null);
    try {
      await saveJson(`/api/shows/${showId}/classes/${path}`, 'POST', body, fallback);
      setSaid(did((await reload())?.classes ?? classes));
    } catch (e) {
      setError(messageOf(e, fallback));
    } finally {
      setBusy(false);
    }
  }

  const move = (its: ShowClass[], day: string) =>
    send('day', { class_ids: its.map((c) => c.id), class_date: day }, 'Could not move the classes.', () => ({
      text: `Moved ${classCount(its.length)} to ${formatClassDate(day)}.`,
    }));
  const give = (its: ShowClass[], to: Whose) =>
    send(
      'association',
      { class_ids: its.map((c) => c.id), association_id: to.id },
      'Could not change whose the classes are.',
      (now) => givenTo(to.code, now.filter((c) => its.some((i) => i.id === c.id)).map(classIs), givesCodes),
    );

  return (
    <>
      {strays > 0 && (
        <Warning title={`${classCount(strays)} ${strays === 1 ? 'is' : 'are'} not on a show day`}>
          <p>
            The show now runs{' '}
            {dates.length > 1
              ? `${formatClassDate(dates[0])} to ${formatClassDate(dates[dates.length - 1])}`
              : `on ${formatClassDate(dates[0])}`}
            . {strays === 1 ? 'This one' : 'These'} kept the day {strays === 1 ? 'it was' : 'they were'} built on, and
            cannot be changed until {strays === 1 ? 'it is' : 'they are'} moved.
          </p>
          {strayDays.map(([day, its]) => (
            <label key={day} className="flex flex-wrap items-center gap-x-3 gap-y-1">
              <span>
                <strong>{formatClassDate(day)}</strong> — {classCount(its.length)}
              </span>
              <select
                value=""
                disabled={busy}
                onChange={(e) => e.target.value && void move(its, e.target.value)}
                aria-label={`Move ${classCount(its.length)} from ${formatClassDate(day)}`}
                className={select}
                style={field}
              >
                <option value="">{busy ? 'Moving…' : 'Move to…'}</option>
                {dates.map((d) => (
                  <option key={d} value={d}>
                    {formatClassDate(d)}
                  </option>
                ))}
              </select>
            </label>
          ))}
          <p style={{ color: 'var(--muted)' }}>
            To move only some of them, tick them in the schedule below. One the show no longer has is removed there.
          </p>
        </Warning>
      )}
      {[...left]
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([code, its]) => {
          const one = its.length === 1;
          return (
            <Warning key={code} title={`${classCount(its.length)} ${one ? 'is' : 'are'} still ${code}’s`}>
              <p>
                This show no longer runs under {code}. {one ? 'It keeps' : 'They keep'} {code}&rsquo;s divisions, events
                and codes until you say whose {one ? 'it is' : 'they are'} now.
              </p>
              <label className="flex items-center gap-2">
                Make {one ? 'it' : `all ${its.length}`}
                <select
                  value=""
                  disabled={busy}
                  onChange={(e) => {
                    const to = choices.find((o) => (o.id ?? 'open') === e.target.value);
                    if (to) void give(its, to);
                  }}
                  aria-label={`Whose the ${classCount(its.length)} left from ${code} ${one ? 'is' : 'are'} now`}
                  className={select}
                  style={field}
                >
                  <option value="">{busy ? 'Changing…' : 'Pick an association…'}</option>
                  {choices.map((o) => (
                    <option key={o.id ?? 'open'} value={o.id ?? 'open'}>
                      {whoseOption(o.code)}
                    </option>
                  ))}
                </select>
              </label>
            </Warning>
          );
        })}
      {error && (
        <p className="text-sm" role="alert" style={{ color: 'var(--error)' }}>
          {error}
        </p>
      )}
      {said && !error && (
        <p
          className="text-sm"
          role="status"
          style={{ color: said.short ? 'var(--text-deep)' : 'var(--success-strong)' }}
        >
          {said.text}
        </p>
      )}
    </>
  );
}
