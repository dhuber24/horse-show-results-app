'use client';

import { useId, type ReactNode } from 'react';
import AssociationChecklist from '@/components/AssociationChecklist';
import type { AssociationOption } from '@/components/AssociationSelect';
import RequestClub from '@/components/RequestClub';
import { differentStyle } from '@/components/OrganizationSetting';
import { AutosaveNavLink } from '@/app/admin/shows/[id]/setup/_lib/StepAutosave';
import type { DefaultsCheck } from '@/lib/association-defaults';
import { SHOW_QUESTION, inWords } from '@/lib/company-associations';
import { pickedAssociations } from '@/lib/show-breed-association';
import { clubStepHref } from '@/lib/show-clubs';

/**
 * *What type of Breed/Club show is this?*, on Step 1 of every show (the owner's
 * request, 2026-12-29): as many breed associations and clubs as it is put on for,
 * or none. New Show, a show's Basics & Staff and a show bill's confirm page ask it
 * alike; a new show starts with its organization's answers (`ShowsQuestion`).
 *
 * It was one breed association here, and the clubs seven steps on. What a club
 * charges and which classes it approves are still asked there, once there are
 * classes (*Club Fees & Classes*).
 *
 * **Checking one that is not the organization's default is confirmed** (the owner,
 * 2026-12-30; `lib/association-defaults.ts`), under the checklist, where a check
 * that was a slip is taken back.
 *
 * Controlled, with no save of its own, like `RegistrationQuestions` beside it.
 */
export default function ShowAssociationsQuestion({
  options,
  picked,
  onChange,
  hint,
  showId,
  check,
  children,
}: {
  /** Every breed association and club to choose from, in the order to list them. */
  options: AssociationOption[];
  /** The ones picked, by id. */
  picked: string[];
  onChange: (picked: string[]) => void;
  /** What the answer does on this page, after *Check all that apply*. */
  hint: string;
  /** The show, once there is one. */
  showId?: string;
  /** The ones checked beside the organization's defaults (`useDefaultsCheck`). Left out,
   *  nothing is said of them. */
  check?: DefaultsCheck;
  /** Where the answer came from, and what changing it will do. */
  children?: ReactNode;
}) {
  const headingId = useId();
  const clubs = pickedAssociations(options, picked).clubs.map((a) => a.code);
  const clubStep = 'Club Fees & Classes';
  const change = (ids: string[]) => {
    check?.changed(ids);
    onChange(ids);
  };
  return (
    <div role="group" aria-labelledby={headingId} className="space-y-3">
      <div>
        <h3 id={headingId} className="text-sm font-semibold" style={{ color: 'var(--foreground)' }}>
          {SHOW_QUESTION}
        </h3>
        <p className="text-xs mt-0.5" style={{ color: 'var(--muted)' }}>
          Check all that apply. {hint} With no breed association checked, it is an Open show.
        </p>
      </div>
      <AssociationChecklist options={options} picked={picked} onChange={change} />
      {check && check.notes.length > 0 && (
        <div className="space-y-2" aria-live="polite">
          {check.notes.map(({ id, line, asks }) =>
            asks ? (
              <div key={id} className="rounded border border-l-4 px-3 py-2 space-y-2" style={differentStyle}>
                <p className="text-sm" style={{ color: 'var(--warning-strong)' }}>
                  {line}
                </p>
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={() => check.confirm(id)}
                    className="text-sm font-medium rounded px-3 py-1.5"
                    style={{ backgroundColor: 'var(--accent)', color: 'var(--surface)' }}
                  >
                    Confirm and proceed
                  </button>
                  <button
                    type="button"
                    onClick={() => change(picked.filter((other) => other !== id))}
                    className="text-sm rounded px-3 py-1.5 border"
                    style={{
                      borderColor: 'var(--border)',
                      backgroundColor: 'var(--surface)',
                      color: 'var(--foreground)',
                    }}
                  >
                    Cancel
                  </button>
                </div>
              </div>
            ) : (
              <p key={id} className="text-xs" style={{ color: 'var(--warning-strong)' }}>
                {line}
              </p>
            ),
          )}
        </div>
      )}
      {children}
      {clubs.length > 0 && (
        <p className="text-xs" style={{ color: 'var(--muted)' }}>
          What {inWords(clubs)} {clubs.length > 1 ? 'charge' : 'charges'}, and the classes{' '}
          {clubs.length > 1 ? 'they approve' : 'it approves'}, are set on the{' '}
          {showId ? (
            <AutosaveNavLink href={clubStepHref(showId)} className="underline" style={{ color: 'var(--accent)' }}>
              {clubStep}
            </AutosaveNavLink>
          ) : (
            clubStep
          )}{' '}
          step, once the show has classes.
        </p>
      )}
      <RequestClub showId={showId} />
    </div>
  );
}
