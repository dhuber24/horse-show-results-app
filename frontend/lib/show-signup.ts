import { SIGNUP_PAUSED } from './registration-window';

/**
 * Whether somebody not yet signed up can sign up for this show online today.
 *
 * `signup_open` off the show payload (`self_entry.signup_open`), decided on the
 * server: while the show is published or under way, through the last day its
 * office named, which can be the show's last (migration 159). Read through here
 * because of what a missing answer means, an older backend's: open at a
 * published show and closed at a running one.
 */
export function signupIsOpen(show: { status: string; signup_open?: boolean | null }): boolean {
  if (show.status === 'PUBLISHED') return show.signup_open !== false;
  return show.status === 'ACTIVE' && show.signup_open === true;
}

/**
 * Where "Sign up" goes for a show, by the show's status and its sign-up deadline.
 *
 * Every show the public can see carries one, because the question somebody is
 * asking when they find a show in a list is "can I enter this?", and making
 * them open the show to find out is one step too many.
 *
 *   * **Sign-up open** (`signupIsOpen`), before the show or while it runs — the
 *     registration flow. A signed-out visitor is sent to sign in first and
 *     brought back (`/shows/[id]/register` redirects with `?next=`), and the
 *     sign-in page offers account creation with the same return path.
 *   * **Past its last day to sign up online**, published or under way — the
 *     office may still take a late entry. So the link is to the show's contact
 *     form, which opens with the subject filled in and a line saying why they
 *     are there, rather than a dead button.
 *   * **Locked** (`paused`) — the contact form too, to ask when it takes
 *     sign-ups again. The office can't take an entry there either.
 *   * Anything else — a finished show — has nothing to sign up for.
 */
export type SignUpLink = { href: string; label: string; hint: string };

export const ENTERING_TOPIC = 'entering';

export function signUpLink(
  showId: string,
  status: string,
  signupOpen?: boolean,
  paused?: boolean,
): SignUpLink | null {
  if (signupIsOpen({ status, signup_open: signupOpen })) {
    return {
      href: `/shows/${showId}/register`,
      label: 'Sign up for this show',
      // "Any": a show that sells no stalls, shavings or camping has no stalls
      // step, and this is read before anybody knows which kind of show it is.
      hint:
        status === 'ACTIVE'
          ? 'This show is under way and still taking sign-ups.'
          : 'Profile, horses and any stalls, then classes.',
    };
  }
  if (paused && (status === 'PUBLISHED' || status === 'ACTIVE')) {
    return {
      href: `/shows/${showId}/contact?about=${ENTERING_TOPIC}`,
      label: 'Message the show office',
      hint: `${SIGNUP_PAUSED} Ask the office when it will.`,
    };
  }
  if (status === 'PUBLISHED' || status === 'ACTIVE') {
    return {
      href: `/shows/${showId}/contact?about=${ENTERING_TOPIC}`,
      label: 'Sign up — message the show office',
      hint:
        status === 'ACTIVE'
          ? 'This show is under way. Ask the office whether they are still taking entries.'
          : 'Online sign-up has closed. Ask the office whether they are still taking entries.',
    };
  }
  return null;
}
