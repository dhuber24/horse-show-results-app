import NextAuth from 'next-auth';
import Credentials from 'next-auth/providers/credentials';

const API_URL = process.env.API_URL || 'http://backend:8000';

/** The account's role and email as the backend has them now. */
async function currentAccount(userId: string): Promise<{ role: string; email?: string } | null> {
  try {
    const res = await fetch(`${API_URL}/users/me`, {
      headers: { 'X-API-Key': process.env.INTERNAL_API_KEY || '', 'X-User-Id': userId },
      cache: 'no-store',
    });
    if (!res.ok) return null;
    const me = await res.json();
    return typeof me?.role === 'string' ? me : null;
  } catch {
    return null;
  }
}

/**
 * The test account an admin asked to log in as, or null where the backend
 * refuses: it checks that `adminId` is an ADMIN on file and the account a
 * tester (`backend/routers/login_as.py`).
 */
async function testAccount(
  adminId: string,
  userId: string,
): Promise<{ id: string; role: string; email: string; full_name: string } | null> {
  try {
    const res = await fetch(`${API_URL}/login-as`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-API-Key': process.env.INTERNAL_API_KEY || '',
        'X-User-Id': adminId,
      },
      body: JSON.stringify({ user_id: userId }),
      cache: 'no-store',
    });
    return res.ok ? await res.json() : null;
  } catch {
    return null;
  }
}

/** Log In As, on the token: while an admin is in a test account, `id` is that
 *  account's and these two say whose session it is and what to call it. */
type LoginAsClaims = { id: string; adminId?: string; loggedInAs?: string };

export const { handlers, signIn, signOut, auth, unstable_update } = NextAuth({
  providers: [
    Credentials({
      credentials: {
        email: { label: 'Email', type: 'email' },
        password: { label: 'Password', type: 'password' },
      },
      async authorize(credentials) {
        try {
          const res = await fetch(`${API_URL}/auth/verify`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              email: credentials.email,
              password: credentials.password,
            }),
          });
          if (!res.ok) {
            // Auth.js intentionally turns a rejected credentials provider into
            // the generic CredentialsSignin response. Keep its user-facing
            // behavior, while preserving the backend status in server logs so
            // production configuration failures can be diagnosed safely.
            console.warn('Backend rejected credential verification request', {
              apiUrl: API_URL,
              status: res.status,
            });
            return null;
          }
          const user = await res.json();
          return user;
        } catch (error) {
          // Never log submitted credentials. The URL and error are sufficient
          // to distinguish DNS/TLS/connectivity failures from a bad password.
          console.error('Backend credential verification request failed', {
            apiUrl: API_URL,
            error: error instanceof Error ? error.message : String(error),
          });
          return null;
        }
      },
    }),
  ],
  callbacks: {
    async jwt({ token, user, trigger, session }) {
      if (user) {
        token.role = (user as any).role;
        token.id = (user as any).id;
      }
      // The role is minted into the token at sign-in, so a change to it --
      // an exhibitor accepting a company's invite to its staff (migration
      // 218) -- asks for an update, and the role is read again from the
      // backend. Never from what the update was handed: anybody can call it.
      if (trigger === 'update' && typeof token.id === 'string') {
        // Log In As: `loginAs` is a test account's id, or null to go back to
        // the admin's own. Anybody can send either, so neither is believed:
        // the backend decides the first, and the second only ever returns to
        // the id this token was switched from. Refused, nothing changes.
        const claims = token as typeof token & LoginAsClaims;
        const loginAs = (session as { loginAs?: unknown } | null | undefined)?.loginAs;
        if (typeof loginAs === 'string') {
          const adminId = claims.adminId ?? claims.id;
          const account = await testAccount(adminId, loginAs);
          if (account) {
            token.adminId = adminId;
            token.loggedInAs = account.full_name;
            token.id = token.sub = account.id;
            token.email = account.email;
            token.role = account.role;
          }
          return token;
        }
        if (loginAs === null && claims.adminId) {
          const admin = await currentAccount(claims.adminId);
          if (admin) {
            token.id = token.sub = claims.adminId;
            token.email = admin.email;
            token.role = admin.role;
            delete token.adminId;
            delete token.loggedInAs;
          }
          return token;
        }
        const account = await currentAccount(token.id);
        if (account) token.role = account.role;
      }
      return token;
    },
    async session({ session, token }) {
      if (session.user) {
        (session.user as any).role = token.role;
        (session.user as any).id = token.id;
      }
      // Set only while an admin is logged in as a test account.
      const { adminId, loggedInAs } = token as Partial<LoginAsClaims>;
      if (adminId) session.loginAs = { adminId, name: loggedInAs ?? '' };
      return session;
    },
  },
  pages: {
    signIn: '/login',
  },
});
