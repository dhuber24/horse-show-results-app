/**
 * The two questions the show office answers for every show about what an
 * exhibitor may do online, and until when (migration 159), and the sentences
 * that state the answers.
 *
 *   1. **The last day to sign up online** — `shows.entry_deadline`, inclusive,
 *      any day up to the show's last. The show starting does not close it. After
 *      it, somebody not yet signed up asks the office, which moves the day or
 *      types them in. It closes new sign-ups only: somebody already signed up
 *      keeps their registration to amend until the show starts, and while it
 *      runs for as long as sign-up is open (`registration_open`).
 *   2. **How late exhibitors enter and scratch their own classes** —
 *      `shows.self_entry_closes`: until each class starts, never — the show
 *      office makes every class change (migration 185) — or through a day the
 *      office picks (`on_date` with `shows.self_entry_closes_on`, inclusive,
 *      migration 206). Unanswered reads as until each class starts, which is
 *      what every show did before the question was asked. `show_start` (until
 *      the show starts) was the date answer's place before migration 206; it
 *      is no longer offered but is still worded.
 *
 * Asked on setup Step 1 and on the new-show form, and required to publish. The
 * rules are `backend/self_entry.py`; this file only words them, so a screen
 * never decides for itself whether a door is open — it reads `signup_open`,
 * `registration_open` and `class_entry_open` off the payload.
 */

export type SelfEntryCloses = 'class_start' | 'show_start' | 'office_only' | 'on_date';

/** The answers Step 1 offers, in order. `show_start` is not among them. */
export const SELF_ENTRY_OPTIONS: { value: SelfEntryCloses; label: string; hint: string }[] = [
  {
    value: 'class_start',
    label: 'Until each class starts',
    hint:
      'Exhibitors can add and scratch classes from their phone until the class is started at the in-gate.',
  },
  {
    value: 'on_date',
    label: 'Until a date',
    hint: 'The show office makes every class change after this date:',
  },
  {
    value: 'office_only',
    label: 'Never — the show office does it',
    hint:
      'Exhibitors still sign up online, but only the show office enters and scratches classes, ' +
      'before and during the show.',
  },
];

/** `registration` on the preview and sign-up payloads (`self_entry.registration_window`). */
export type RegistrationWindow = {
  /** Somebody not yet signed up may sign up online today. */
  signup_open: boolean;
  /** A locked show (`show_companies.signup_paused`): nobody new, and no new class or
   *  futurity entry, whatever its two answers say. Cancelling and scratching go on. */
  signup_paused?: boolean;
  /** Details, memberships and horses can still be changed: until the show
   *  starts, and while it runs for as long as sign-up is open. Stalls already
   *  booked are the office's once it runs. Optional for a frontend deployed
   *  ahead of the backend that sends it. */
  registration_open?: boolean;
  /** The last day to sign up online, `YYYY-MM-DD`; null when not answered. */
  signup_deadline: string | null;
  /** The class doors are open at all; each class's own state still applies. */
  class_entry_open: boolean;
  /** The answer, with an unanswered show read as `class_start`. */
  class_entry_closes: SelfEntryCloses;
  /** The last day of an `on_date` answer, `YYYY-MM-DD`; null otherwise. */
  class_entry_closes_on?: string | null;
  /** Both questions answered. */
  answered: boolean;
};

/** Both questions answered — what setup Step 1 ticks on and publishing needs.
 *  A date answer counts only with its day. */
export function registrationAnswered(show: {
  entry_deadline?: string | null;
  self_entry_closes?: string | null;
  self_entry_closes_on?: string | null;
}): boolean {
  if (!show.entry_deadline || !show.self_entry_closes) return false;
  return show.self_entry_closes !== 'on_date' || Boolean(show.self_entry_closes_on);
}

/** "Wed, Oct 1". Parsed as a calendar day, so no time zone moves it. */
export function formatDeadline(iso: string): string {
  const [year, month, day] = iso.split('-').map(Number);
  return new Date(year, month - 1, day).toLocaleDateString('en-US', {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
  });
}

/** The sign-up deadline in a sentence, or null when there is none to state. */
export function signupDeadlineText(deadline: string | null | undefined): string | null {
  return deadline ? `Sign up online by ${formatDeadline(deadline)}.` : null;
}

/** How late classes may be changed online, in a sentence. */
export function classEntryText(closes: string | null | undefined, closesOn?: string | null): string {
  if (closes === 'office_only') return 'The show office enters and scratches every class.';
  if (closes === 'on_date' && closesOn)
    return `Classes can be entered and scratched online through ${formatDeadline(closesOn)}.`;
  return closes === 'show_start'
    ? 'Classes can be entered and scratched online until the show starts.'
    : 'Classes can be entered and scratched online until each class starts.';
}

/** What a locked show says of itself (`signup_paused`). No day has gone by, and why is
 *  between the organization and GaitDesk. */
export const SIGNUP_PAUSED = 'This show isn’t taking sign-ups or new entries right now.';

/** Why somebody not yet signed up is being sent to the office. */
export function signupClosedText(deadline: string | null | undefined, paused = false): string {
  if (paused) return SIGNUP_PAUSED;
  return deadline
    ? `Online sign-up closed after ${formatDeadline(deadline)}.`
    : 'Online sign-up has closed.';
}

/** `YYYY-MM-DD` minus whole days, counted in UTC so no time zone moves it. */
function daysBefore(day: string, days: number): string {
  const d = new Date(`${day}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() - days);
  return d.toISOString().slice(0, 10);
}

/** An organization's Show Settings for the two questions (migration 217). Null is
 *  one it leaves to each show. */
export type RegistrationDefaults = {
  entry_deadline_days_before: number | null;
  self_entry_closes: SelfEntryCloses | null;
  self_entry_days_before: number | null;
};

type RegistrationAnswers = {
  start_date: string;
  end_date: string;
  entry_deadline: string;
  self_entry_closes: SelfEntryCloses | '';
  self_entry_closes_on: string;
};

/**
 * Step 1's sign-up questions as the organization's Show Settings answer them, for
 * whatever the office has not answered itself (`touched`). One it has no setting
 * for is blank, so another organization's answer goes when the show is changed to
 * this one. The sign-up deadline and an `on_date` window are counted back from the
 * first day, so they wait for it; the window never passes the last.
 */
export function prefillRegistration<T extends RegistrationAnswers>(
  form: T,
  defaults: RegistrationDefaults | undefined,
  touched: { entry_deadline: boolean; self_entry: boolean },
): T {
  const next = { ...form };
  if (!touched.entry_deadline) {
    const days = defaults?.entry_deadline_days_before;
    next.entry_deadline = days != null && form.start_date ? daysBefore(form.start_date, days) : '';
  }
  if (!touched.self_entry) {
    next.self_entry_closes = defaults?.self_entry_closes ?? '';
    next.self_entry_closes_on = '';
    if (defaults?.self_entry_closes === 'on_date' && form.start_date) {
      const closes = daysBefore(form.start_date, defaults.self_entry_days_before ?? 0);
      next.self_entry_closes_on = form.end_date && closes > form.end_date ? form.end_date : closes;
    }
  }
  return next;
}
