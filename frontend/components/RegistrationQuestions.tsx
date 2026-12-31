'use client';

import OrganizationSetting from '@/components/OrganizationSetting';
import SelfEntryQuestion from '@/components/SelfEntryQuestion';
import type { Differences, StepOneField } from '@/lib/organization-settings';
import { formatDeadline, type SelfEntryCloses } from '@/lib/registration-window';

/**
 * The two registration questions every show answers (migration 159): the last
 * day to sign up online, and how late exhibitors enter and scratch their own
 * classes — until each class starts, never, or through a date the office picks
 * here (migration 206; the date box appears once that answer is chosen). See
 * `lib/registration-window.ts`. The second is `SelfEntryQuestion`, which the
 * organization's Show Settings draws too.
 *
 * Controlled, with no save of its own: it sits inside the new-show form and the
 * Step 1 form, and each saves it with the rest of the show. Required to publish
 * rather than to save, because a show is built over several sittings — so an
 * unanswered question says so in place rather than refusing the form.
 */
export default function RegistrationQuestions({
  entryDeadline,
  selfEntryCloses,
  selfEntryClosesOn,
  endDate,
  onEntryDeadline,
  onSelfEntryCloses,
  onSelfEntryClosesOn,
  different = {},
  unansweredNote = 'A registration date AND Class registration type must be selected before a show can be published',
}: {
  /** `YYYY-MM-DD`, or '' while unanswered. */
  entryDeadline: string;
  selfEntryCloses: SelfEntryCloses | '';
  /** The last day of an `on_date` answer, `YYYY-MM-DD`, or ''. */
  selfEntryClosesOn: string;
  /** The show's last day, `YYYY-MM-DD` or ''. Neither date may pass it. */
  endDate: string;
  onEntryDeadline: (value: string) => void;
  onSelfEntryCloses: (value: SelfEntryCloses) => void;
  onSelfEntryClosesOn: (value: string) => void;
  /** Which answers are not the organization's, highlighted. */
  different?: Differences<StepOneField>;
  /** Said under the questions while either is blank; null says nothing (the
   *  new-show form, which refuses to create the show without them). */
  unansweredNote?: string | null;
}) {
  // A day after the show is over would never close anything, for either
  // question. The backend refuses it too.
  const signupAfterEnd = Boolean(entryDeadline && endDate && entryDeadline > endDate);
  const onDate = selfEntryCloses === 'on_date';
  const closesAfterEnd = Boolean(onDate && selfEntryClosesOn && endDate && selfEntryClosesOn > endDate);
  // Allowed, and easy not to notice: the last people to sign up can't enter
  // themselves in anything.
  const classesCloseFirst = Boolean(
    onDate && selfEntryClosesOn && entryDeadline && !signupAfterEnd && selfEntryClosesOn < entryDeadline,
  );
  const unanswered = !entryDeadline || !selfEntryCloses || (onDate && !selfEntryClosesOn);

  return (
    <div className="space-y-3">
      <h3 className="text-sm font-semibold" style={{ color: 'var(--foreground)' }}>
        Exhibitor registration
      </h3>

      <OrganizationSetting difference={different.entry_deadline}>
        <label className="block">
          <span className="block text-sm mb-1" style={{ color: 'var(--foreground)' }}>
            What is the last day exhibitors can sign up for the show online? *
          </span>
          <input
            type="date"
            value={entryDeadline}
            max={endDate || undefined}
            onChange={(e) => onEntryDeadline(e.target.value)}
            aria-invalid={signupAfterEnd || undefined}
            className="w-44 border rounded px-3 py-2"
            style={{ borderColor: signupAfterEnd ? 'var(--error)' : 'var(--border)' }}
          />
          <span className="block text-xs mt-1" style={{ color: signupAfterEnd ? 'var(--error)' : 'var(--muted)' }}>
            {signupAfterEnd
              ? 'This can be no later than the show’s last day.'
              : 'Any day up to the show’s last. Exhibitors can sign up through the end of it, even while the show is In Progress. Marking the show Completed closes sign-up.'}
          </span>
        </label>
      </OrganizationSetting>

      <OrganizationSetting difference={different.self_entry_closes}>
        <SelfEntryQuestion value={selfEntryCloses} onChange={onSelfEntryCloses} required>
          <input
            type="date"
            value={selfEntryClosesOn}
            max={endDate || undefined}
            onChange={(e) => onSelfEntryClosesOn(e.target.value)}
            aria-label="Last day exhibitors can enter and scratch their own classes"
            aria-invalid={closesAfterEnd || !selfEntryClosesOn || undefined}
            className="w-44 border rounded px-3 py-2"
            style={{ borderColor: closesAfterEnd ? 'var(--error)' : 'var(--border)' }}
          />
          <span className="block text-xs mt-1" style={{ color: closesAfterEnd ? 'var(--error)' : 'var(--muted)' }}>
            {closesAfterEnd
              ? 'This can be no later than the show’s last day.'
              : !selfEntryClosesOn
                ? 'Pick the last day.'
                : 'Exhibitors can make class changes through the end of this day.'}
          </span>
          {classesCloseFirst && !closesAfterEnd && (
            <span className="block text-xs mt-1" style={{ color: 'var(--warning)' }}>
              Sign-up stays open through {formatDeadline(entryDeadline)}. Anybody who signs up after this day needs your
              office to enter their classes.
            </span>
          )}
        </SelfEntryQuestion>
      </OrganizationSetting>

      {unanswered && unansweredNote && (
        <p className="text-xs" style={{ color: 'var(--warning)' }}>
          {unansweredNote}
        </p>
      )}
    </div>
  );
}
