import Link from 'next/link';
import { signupClosedText } from '@/lib/registration-window';
import { ENTERING_TOPIC } from '@/lib/show-signup';

/**
 * What somebody not yet signed up sees on a registration screen once the show's
 * last day to sign up online has passed (migration 159), the show under way or not.
 *
 * A destination, not a locked form: past the deadline the show office may still
 * take this one, so the notice hands them the contact form with the question
 * already framed. It promises nothing, since an office can't add an account to a
 * show (`exhibitor_reach.py`); it moves the last day to sign up online instead.
 * `PUT /signup` refuses the same sign-up with `SIGNUP_CLOSED`; this is only the
 * screen saying so first.
 *
 * A locked show is the other reason (`paused`, `SIGNUP_PAUSED`): no day has gone by,
 * and the office can't take an entry either, so what is asked is when.
 */
export default function SignupClosedNotice({
  showId,
  deadline,
  paused = false,
}: {
  showId: string;
  /** The last day to sign up online, `YYYY-MM-DD`, or null. */
  deadline: string | null;
  paused?: boolean;
}) {
  return (
    <div
      className="mt-4 rounded-lg border p-4 text-sm flex flex-wrap items-center justify-between gap-3"
      style={{ borderColor: 'var(--border)', backgroundColor: 'var(--surface)', color: 'var(--foreground)' }}
    >
      <span>
        {signupClosedText(deadline, paused)}{' '}
        {paused ? 'Ask the show office when it will.' : <>Ask the show office whether they&apos;re still taking entries.</>}
      </span>
      <Link
        href={`/shows/${showId}/contact?about=${ENTERING_TOPIC}`}
        className="text-sm font-medium px-3 py-1.5 rounded text-white shrink-0"
        style={{ backgroundColor: 'var(--accent)' }}
      >
        Message the show office →
      </Link>
    </div>
  );
}
