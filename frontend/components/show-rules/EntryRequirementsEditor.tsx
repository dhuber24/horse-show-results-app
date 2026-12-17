'use client';

import { Fragment, useId, useRef, useState } from 'react';
import FoldingSection from '@/components/FoldingSection';
import { useRegisterStepAutosave, useRegisterUnsavedChanges } from '@/app/admin/shows/[id]/setup/_lib/StepAutosave';
import { COMMON_CARD_KINDS, MAX_CARD_KIND_LENGTH } from '@/lib/competition-cards';
import { ageText } from '@/lib/division-label';
import { allowedStatuses, RIDER_STATUSES, RIDER_STATUS_LABELS, type RiderStatus } from '@/lib/rider-status';
import {
  AGE_BASES,
  AGE_BASIS_LABELS,
  AGE_DATE_PROMPT,
  ageDateFromValue,
  ageDateValue,
  agesSummary,
  DEFAULT_AGE_BASIS,
  exampleShowYear,
  hasAges,
  longDate,
  MAX_STATEMENT_LENGTH,
  OFF,
  requirementParts,
  statusesSummary,
  type AgeBasis,
  type AgeRule,
  type DivisionRequirement,
  type EntryRequirements,
} from '@/lib/show-rules';
import { SaveRow, type RulesOwner } from './parts';

/**
 * Entry Requirements (migration 225): what an entry needs, each one off until
 * the organizer turns it on. They **flag, never refuse**
 * (`backend/division_requirements.py`): the entry is kept, with what is missing
 * marked for the office.
 *
 * - **Checked at the registration desk**, for the whole show: membership cards
 *   and registration papers. On, the desk checks them in person, and GaitDesk
 *   flags a missing membership number or horse registration for the
 *   associations the show runs under.
 * - **Rider ages**, the exception: a division's ages, typed with its name on
 *   Divisions & Events, **refuse** a rider outside them, as Horses & Riders
 *   does (`backend/division_ages.py`). Here each division with ages says how it
 *   counts a rider's age (`AGE_BASES`); one with none is not listed. "A date you
 *   choose" is picked on a calendar of the show's year and the year before it --
 *   on the organization's page, of an example show year, since each show reads
 *   the same day in its own year.
 * - **Rider status**, which refuses as the ages do (`backend/rider_status.py`,
 *   migration 229): which of Youth, Amateur/Non-Pro and Open may enter each
 *   division. All three ticked, the default, is every rider and saves as null.
 * - **Per division**: the rider's relationship to the horse's owner, a signed
 *   statement in the organizer's own words, and a competition card of a kind
 *   the organizer names ("Amateur").
 */

type DivisionDraft = {
  ageAsOf: AgeBasis;
  /** The date picker's value, "2026-12-01": kept as typed, and read at save,
   *  so a year half typed on the keyboard is not snapped back. */
  ageDate: string;
  relationship: boolean;
  statementOn: boolean;
  /** Kept while the box is unticked, so ticking it again brings the words back. */
  statement: string;
  cardOn: boolean;
  card: string;
  /** The rider statuses ticked as able to enter; all three is every rider. */
  statuses: RiderStatus[];
};
type Draft = { membership: boolean; papers: boolean; divisions: Record<string, DivisionDraft> };

export type EntryRequirementsBody = {
  requires_membership_card_check: boolean;
  requires_registration_papers_check: boolean;
  divisions: {
    id: string;
    age_as_of: AgeBasis;
    /** Null keeps the division's own: a date not picked where it is not used. */
    age_date_month: number | null;
    age_date_day: number | null;
    age_date_year_before: boolean | null;
    requires_relationship_to_owner: boolean;
    attestation_text: string | null;
    required_card: string | null;
    /** Null is every status. */
    rider_statuses: RiderStatus[] | null;
  }[];
};

/** The show year the date pickers are shown in: the show's own, or on the
 *  organization's page an example one. */
function yearOf(req: EntryRequirements): number {
  const year = Number(req.show_start_date?.slice(0, 4));
  return Number.isInteger(year) && year > 0 ? year : exampleShowYear(new Date());
}

function draftOf(req: EntryRequirements): Draft {
  const year = yearOf(req);
  return {
    membership: req.requires_membership_card_check,
    papers: req.requires_registration_papers_check,
    divisions: Object.fromEntries(
      req.divisions.map((d) => [
        d.id,
        {
          ageAsOf: d.age_as_of ?? DEFAULT_AGE_BASIS,
          ageDate: ageDateValue(d, year),
          relationship: d.requires_relationship_to_owner,
          statementOn: Boolean(d.attestation_text?.trim()),
          statement: d.attestation_text ?? '',
          cardOn: Boolean(d.required_card?.trim()),
          card: d.required_card ?? '',
          statuses: allowedStatuses(d.rider_statuses) ?? [...RIDER_STATUSES],
        },
      ]),
    ),
  };
}

const EMPTY: DivisionDraft = {
  ageAsOf: DEFAULT_AGE_BASIS,
  ageDate: '',
  relationship: false,
  statementOn: false,
  statement: '',
  cardOn: false,
  card: '',
  statuses: [...RIDER_STATUSES],
};

const DESK = 'desk';
const AGES = 'ages';
const STATUSES = 'statuses';
const DIVISIONS = 'divisions';

/** How a division's draft counts a rider's age; its saved day where the
 *  picker holds none. */
function ruleOf(d: DivisionRequirement, dd: DivisionDraft, year: number): AgeRule {
  return { ...d, age_as_of: dd.ageAsOf, ...(ageDateFromValue(dd.ageDate, year) ?? {}) };
}

/** What a save sends, or the first thing that stops it, the division it is in
 *  and the section to open on it. */
function requestOf(
  draft: Draft,
  req: EntryRequirements,
): { body: EntryRequirementsBody } | { problem: string; id: string; section: string } {
  const year = yearOf(req);
  const divisions: EntryRequirementsBody['divisions'] = [];
  for (const d of req.divisions) {
    const dd = draft.divisions[d.id] ?? EMPTY;
    const statement = dd.statement.trim();
    const card = dd.card.trim().replace(/\s+/g, ' ');
    const picked = ageDateFromValue(dd.ageDate, year);
    if (hasAges(d) && dd.ageAsOf === 'date' && !picked)
      return {
        problem: `${d.label}: choose a date in ${year - 1} or ${year} to count a rider's age on.`,
        id: d.id,
        section: AGES,
      };
    if (dd.statuses.length === 0)
      return {
        problem: `${d.label}: tick at least one rider status that may enter it — all three for every rider.`,
        id: d.id,
        section: STATUSES,
      };
    if (dd.statementOn && !statement)
      return {
        problem: `${d.label}: type the statement exhibitors sign, or untick it.`,
        id: d.id,
        section: DIVISIONS,
      };
    if (dd.cardOn && !card)
      return {
        problem: `${d.label}: name the card an entry needs, such as Amateur, or untick it.`,
        id: d.id,
        section: DIVISIONS,
      };
    divisions.push({
      id: d.id,
      age_as_of: dd.ageAsOf,
      age_date_month: picked?.age_date_month ?? null,
      age_date_day: picked?.age_date_day ?? null,
      age_date_year_before: picked?.age_date_year_before ?? null,
      requires_relationship_to_owner: dd.relationship,
      attestation_text: dd.statementOn ? statement : null,
      required_card: dd.cardOn ? card : null,
      rider_statuses: allowedStatuses(dd.statuses),
    });
  }
  return {
    body: {
      requires_membership_card_check: draft.membership,
      requires_registration_papers_check: draft.papers,
      divisions,
    },
  };
}

/** Comparable: what a save would send, so a ticked-off box's kept words are not a change. */
function sendable(draft: Draft, req: EntryRequirements): string {
  return JSON.stringify({
    m: draft.membership,
    p: draft.papers,
    d: req.divisions.map((d) => {
      const dd = draft.divisions[d.id] ?? EMPTY;
      return [
        dd.ageAsOf,
        dd.ageDate,
        dd.relationship,
        dd.statementOn && dd.statement.trim(),
        dd.cardOn && dd.card.trim(),
        RIDER_STATUSES.filter((status) => dd.statuses.includes(status)).join(),
      ];
    }),
  });
}

export default function EntryRequirementsEditor({
  initial,
  onSave,
  owner,
}: {
  initial: EntryRequirements;
  /** Saves and resolves to what was saved; throws an Error with the reason. */
  onSave: (body: EntryRequirementsBody) => Promise<EntryRequirements>;
  owner: RulesOwner;
}) {
  const cardList = useId();
  const [req, setReq] = useState(initial);
  const [draft, setDraft] = useState<Draft>(() => draftOf(initial));
  const saved = useRef(sendable(draftOf(initial), initial));
  const [folded, setFolded] = useState<Record<string, boolean>>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [badId, setBadId] = useState<string | null>(null);
  const [done, setDone] = useState(false);

  const request = requestOf(draft, req);
  const changed = () => sendable(draft, req) !== saved.current;

  async function save(): Promise<boolean> {
    const current = requestOf(draft, req);
    if (!('body' in current)) {
      setError(current.problem);
      setBadId(current.id);
      setFolded((prev) => ({ ...prev, [current.section]: false }));
      return false;
    }
    setBusy(true);
    setError(null);
    setBadId(null);
    setDone(false);
    try {
      const next = await onSave(current.body);
      const nextDraft = draftOf(next);
      saved.current = sendable(nextDraft, next);
      setReq(next);
      setDraft(nextDraft);
      setDone(true);
      setFolded({ [DESK]: true, [AGES]: true, [STATUSES]: true, [DIVISIONS]: true });
      return true;
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not save these requirements.');
      return false;
    } finally {
      setBusy(false);
    }
  }

  useRegisterStepAutosave(
    async () => {
      if (changed() && 'body' in requestOf(draft, req) && !(await save()))
        throw new Error('Entry Requirements were not saved.');
    },
    () => changed() && 'body' in request,
  );
  useRegisterUnsavedChanges(() => changed() && !('body' in request));

  const touch = () => {
    setDone(false);
    setError(null);
    setBadId(null);
  };
  const setDivision = (id: string, patch: Partial<DivisionDraft>) => {
    setDraft((prev) => ({
      ...prev,
      divisions: { ...prev.divisions, [id]: { ...(prev.divisions[id] ?? EMPTY), ...patch } },
    }));
    touch();
  };
  const toggle = (key: string) => () => setFolded((prev) => ({ ...prev, [key]: !prev[key] }));

  const deskParts = [draft.membership && 'Membership cards', draft.papers && 'Horse registration papers'].filter(
    Boolean,
  );
  const asking = req.divisions.filter((d) => {
    const dd = draft.divisions[d.id] ?? EMPTY;
    return requirementParts({
      requires_relationship_to_owner: dd.relationship,
      attestation_text: dd.statementOn ? dd.statement : null,
      required_card: dd.cardOn ? dd.card : null,
    }).length;
  });
  const divisionsSummary =
    req.divisions.length === 0
      ? 'No divisions yet'
      : asking.length === 0
        ? OFF
        : `${asking.map((d) => d.label).join(', ')} — ${asking.length} of ${req.divisions.length} division${req.divisions.length === 1 ? '' : 's'} ask for something`;

  const aged = req.divisions.filter(hasAges);
  const where = owner === 'organization' ? 'the Divisions & Events page' : 'the Divisions & Events step';
  const year = yearOf(req);

  const cell = 'px-2 py-1.5 align-top';
  return (
    <div className="space-y-4">
      <FoldingSection
        title="Checked at the Registration Desk"
        hint="For the whole show. Turned on, the office checks these in person, and GaitDesk flags an exhibitor's missing membership number or a horse's missing registration for the associations the show runs under. Nobody is turned away."
        summary={deskParts.length > 0 ? deskParts.join(' and ') : OFF}
        open={!folded[DESK]}
        onToggle={toggle(DESK)}
      >
        <div className="space-y-3">
          <label className="flex items-start gap-2 text-sm" style={{ color: 'var(--foreground)' }}>
            <input
              type="checkbox"
              className="mt-1"
              checked={draft.membership}
              onChange={(e) => {
                setDraft((prev) => ({ ...prev, membership: e.target.checked }));
                touch();
              }}
            />
            <span>
              Membership cards
              <span className="block text-xs" style={{ color: 'var(--muted)' }}>
                The exhibitor&apos;s card for each association or club the show runs under.
              </span>
            </span>
          </label>
          <label className="flex items-start gap-2 text-sm" style={{ color: 'var(--foreground)' }}>
            <input
              type="checkbox"
              className="mt-1"
              checked={draft.papers}
              onChange={(e) => {
                setDraft((prev) => ({ ...prev, papers: e.target.checked }));
                touch();
              }}
            />
            <span>
              Horse registration papers
              <span className="block text-xs" style={{ color: 'var(--muted)' }}>
                Each horse&apos;s registration certificate, for the associations the show runs under.
              </span>
            </span>
          </label>
        </div>
      </FoldingSection>

      <FoldingSection
        title="Rider Ages"
        hint={`A division's rider ages, typed beside its name on ${where}, are a requirement. An exhibitor outside them cannot enter its classes online, and the desk is stopped unless the office enters them anyway. So is a rider with no date of birth on file. Choose how each division counts a rider's age.`}
        summary={agesSummary(req.divisions.map((d) => ({ ...d, ...ruleOf(d, draft.divisions[d.id] ?? EMPTY, year) })))}
        open={!folded[AGES]}
        onToggle={toggle(AGES)}
      >
        {aged.length === 0 ? (
          <p className="text-sm" style={{ color: 'var(--muted)' }}>
            {req.divisions.length === 0
              ? 'No divisions yet.'
              : `No division has rider ages, so every division is open to every age. Type ages beside a division on ${where} to make them a requirement.`}
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="text-sm w-full">
              <thead>
                <tr className="text-xs text-left" style={{ color: 'var(--muted)' }}>
                  <th className={`${cell} font-normal`}>Division</th>
                  <th className={`${cell} font-normal`}>Rider ages</th>
                  <th className={`${cell} font-normal`}>How a rider&apos;s age is counted</th>
                </tr>
              </thead>
              <tbody>
                {aged.map((d) => {
                  const dd = draft.divisions[d.id] ?? EMPTY;
                  const picked = ageDateFromValue(dd.ageDate, year);
                  return (
                    <tr key={d.id} className="border-t" style={{ borderColor: 'var(--bg-subtle)' }}>
                      <td className={cell} style={{ color: 'var(--foreground)' }}>
                        {d.name}
                      </td>
                      <td className={cell} style={{ color: 'var(--foreground)' }}>
                        {ageText(d.age_min, d.age_max)}
                      </td>
                      <td className={cell}>
                        <select
                          value={dd.ageAsOf}
                          onChange={(e) => setDivision(d.id, { ageAsOf: e.target.value as AgeBasis })}
                          aria-label={`${d.label}: how a rider's age is counted`}
                          className="border rounded px-2 py-1 text-sm cursor-pointer"
                          style={{
                            borderColor: 'var(--border)',
                            color: 'var(--foreground)',
                            backgroundColor: 'var(--surface)',
                          }}
                        >
                          {AGE_BASES.map((basis) => (
                            <option key={basis} value={basis}>
                              {AGE_BASIS_LABELS[basis]}
                            </option>
                          ))}
                        </select>
                        {dd.ageAsOf === 'date' && (
                          <label className="block mt-2 text-xs max-w-sm" style={{ color: 'var(--muted)' }}>
                            {AGE_DATE_PROMPT}.
                            <input
                              type="date"
                              value={dd.ageDate}
                              min={`${year - 1}-01-01`}
                              max={`${year}-12-31`}
                              onChange={(e) => setDivision(d.id, { ageDate: e.target.value })}
                              aria-label={`${d.label}: ${AGE_DATE_PROMPT}`}
                              aria-invalid={badId === d.id && !picked}
                              className="block mt-1 border rounded px-2 py-1 text-sm cursor-pointer"
                              style={{
                                borderColor: badId === d.id && !picked ? 'var(--error)' : 'var(--border)',
                                color: 'var(--foreground)',
                                backgroundColor: 'var(--surface)',
                              }}
                            />
                            <span className="block mt-1">
                              {picked
                                ? `${owner === 'organization' ? `For a show in ${year}, a` : 'A'} rider's age on ${longDate(dd.ageDate)} is their age for all of ${year}.`
                                : `Choose a day in ${year - 1} or ${year}.`}
                            </span>
                          </label>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
            {aged.length < req.divisions.length && (
              <p className="text-xs mt-2" style={{ color: 'var(--muted)' }}>
                A division with no rider ages is open to every age, and is not listed here.
              </p>
            )}
          </div>
        )}
      </FoldingSection>

      <FoldingSection
        title="Rider Status"
        hint="Which riders may enter each division: Youth, Amateur/Non-Pro or Open, as each rider says on their profile. A rider whose status is not ticked cannot enter the division's classes online, and the desk is stopped unless the office enters them anyway. So is a rider with no status on file. All three ticked is every rider."
        summary={statusesSummary(
          req.divisions.map((d) => ({ rider_statuses: (draft.divisions[d.id] ?? EMPTY).statuses })),
        )}
        open={!folded[STATUSES]}
        onToggle={toggle(STATUSES)}
      >
        {req.divisions.length === 0 ? (
          <p className="text-sm" style={{ color: 'var(--muted)' }}>
            No divisions to set yet.
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="text-sm w-full">
              <thead>
                <tr className="text-xs text-left" style={{ color: 'var(--muted)' }}>
                  <th className={`${cell} font-normal`}>Division</th>
                  {RIDER_STATUSES.map((status) => (
                    <th key={status} className={`${cell} font-normal`}>
                      {RIDER_STATUS_LABELS[status]}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {req.divisions.map((d) => {
                  const dd = draft.divisions[d.id] ?? EMPTY;
                  const nobody = badId === d.id && dd.statuses.length === 0;
                  return (
                    <tr key={d.id} className="border-t" style={{ borderColor: 'var(--bg-subtle)' }}>
                      <td className={cell} style={{ color: nobody ? 'var(--error)' : 'var(--foreground)' }}>
                        {d.label}
                      </td>
                      {RIDER_STATUSES.map((status) => (
                        <td key={status} className={cell}>
                          <input
                            type="checkbox"
                            checked={dd.statuses.includes(status)}
                            onChange={(e) =>
                              setDivision(d.id, {
                                statuses: RIDER_STATUSES.filter((s) =>
                                  s === status ? e.target.checked : dd.statuses.includes(s),
                                ),
                              })
                            }
                            aria-label={`${d.label}: ${RIDER_STATUS_LABELS[status]} riders may enter`}
                            aria-invalid={nobody || undefined}
                          />
                        </td>
                      ))}
                    </tr>
                  );
                })}
              </tbody>
            </table>
            <p className="text-xs mt-2" style={{ color: 'var(--muted)' }}>
              GaitDesk goes by these boxes, never by a division&apos;s name: untick Open on an Amateur division to keep
              Open riders out of it.
            </p>
          </div>
        )}
      </FoldingSection>

      <FoldingSection
        title="What Each Division Asks For"
        hint="When an exhibitor enters a class in a division, GaitDesk asks for what is ticked here and flags an entry without it. The office decides what to do; nobody is turned away."
        summary={divisionsSummary}
        open={!folded[DIVISIONS]}
        onToggle={toggle(DIVISIONS)}
      >
        {req.divisions.length === 0 ? (
          <p className="text-sm" style={{ color: 'var(--muted)' }}>
            {owner === 'organization'
              ? 'No divisions yet. Add them on the Divisions & Events page, then set what each asks for here.'
              : 'This show has no divisions yet. Add them on the Divisions & Events step, then set what each asks for here.'}
          </p>
        ) : (
          <div className="overflow-x-auto">
            <datalist id={cardList}>
              {COMMON_CARD_KINDS.map((kind) => (
                <option key={kind} value={kind} />
              ))}
            </datalist>
            <table className="text-sm w-full">
              <thead>
                <tr className="text-xs text-left" style={{ color: 'var(--muted)' }}>
                  <th className={`${cell} font-normal`}>Division</th>
                  <th className={`${cell} font-normal`}>Relationship to owner</th>
                  <th className={`${cell} font-normal`}>Competition card</th>
                  <th className={`${cell} font-normal`}>Signed statement</th>
                </tr>
              </thead>
              <tbody>
                {req.divisions.map((d) => {
                  const dd = draft.divisions[d.id] ?? EMPTY;
                  const bad = badId === d.id;
                  return (
                    <Fragment key={d.id}>
                      <tr className="border-t" style={{ borderColor: 'var(--bg-subtle)' }}>
                        <td className={cell} style={{ color: 'var(--foreground)' }}>
                          {d.label}
                        </td>
                        <td className={cell}>
                          <input
                            type="checkbox"
                            checked={dd.relationship}
                            onChange={(e) => setDivision(d.id, { relationship: e.target.checked })}
                            aria-label={`${d.label}: ask the rider's relationship to the horse's owner`}
                          />
                        </td>
                        <td className={cell}>
                          <div className="flex items-center gap-2">
                            <input
                              type="checkbox"
                              checked={dd.cardOn}
                              onChange={(e) => setDivision(d.id, { cardOn: e.target.checked })}
                              aria-label={`${d.label}: an entry needs a competition card`}
                            />
                            {dd.cardOn && (
                              <input
                                type="text"
                                list={cardList}
                                value={dd.card}
                                maxLength={MAX_CARD_KIND_LENGTH}
                                placeholder="e.g. Amateur"
                                onChange={(e) => setDivision(d.id, { card: e.target.value })}
                                aria-label={`${d.label}: which card`}
                                aria-invalid={bad && !dd.card.trim()}
                                className="w-36 border rounded px-2 py-1 text-sm"
                                style={{ borderColor: bad && !dd.card.trim() ? 'var(--error)' : 'var(--border)' }}
                              />
                            )}
                          </div>
                        </td>
                        <td className={cell}>
                          <input
                            type="checkbox"
                            checked={dd.statementOn}
                            onChange={(e) => setDivision(d.id, { statementOn: e.target.checked })}
                            aria-label={`${d.label}: exhibitors sign a statement`}
                          />
                        </td>
                      </tr>
                      {dd.statementOn && (
                        <tr>
                          <td colSpan={4} className="px-2 pb-2">
                            <label className="block text-xs" style={{ color: 'var(--muted)' }}>
                              What an exhibitor entering {d.label} signs
                              <textarea
                                rows={3}
                                value={dd.statement}
                                maxLength={MAX_STATEMENT_LENGTH}
                                placeholder="e.g. I certify that I meet this division's eligibility rules for the current year."
                                onChange={(e) => setDivision(d.id, { statement: e.target.value })}
                                aria-invalid={bad && !dd.statement.trim()}
                                className="mt-1 block w-full border rounded px-2 py-1 text-sm"
                                style={{
                                  borderColor: bad && !dd.statement.trim() ? 'var(--error)' : 'var(--border)',
                                  color: 'var(--foreground)',
                                }}
                              />
                            </label>
                          </td>
                        </tr>
                      )}
                    </Fragment>
                  );
                })}
              </tbody>
            </table>
            <p className="text-xs mt-2" style={{ color: 'var(--muted)' }}>
              A card is matched by its kind, ignoring capitals and spaces: an exhibitor needs a current card of that
              kind on file. A statement is recorded on the entry once the exhibitor ticks it; GaitDesk does not check
              it.
            </p>
          </div>
        )}
      </FoldingSection>

      <SaveRow busy={busy} disabled={!changed()} saved={done && !changed()} error={error} onSave={() => void save()} />
      <p className="text-xs" style={{ color: 'var(--muted)' }}>
        {owner === 'organization'
          ? 'Every new show starts with these, for each of its divisions named the same as one of yours. Changing them changes no show that exists.'
          : 'Applies to entries made from now on. An entry already made keeps the flags it was given.'}
      </p>
    </div>
  );
}
