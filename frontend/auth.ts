import NextAuth from 'next-auth';
import Credentials from 'next-auth/providers/credentials';

const API_URL = process.env.API_URL || 'http://backend:8000';

/** The account's role as the backend has it now. */
async function currentRole(userId: string): Promise<string | null> {
  try {
    const res = await fetch(`${API_URL}/users/me`, {
      headers: { 'X-API-Key': process.env.INTERNAL_API_KEY || '', 'X-User-Id': userId },
      cache: 'no-store',
    });
    if (!res.ok) return null;
    const me = await res.json();
    return typeof me?.role === 'string' ? me.role : null;
  } catch {
    return null;
  }
}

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
    async jwt({ token, user, trigger }) {
      if (user) {
        token.role = (user as any).role;
        token.id = (user as any).id;
      }
      // The role is minted into the token at sign-in, so a change to it --
      // an exhibitor accepting a company's invite to its staff (migration
      // 218) -- asks for an update, and the role is read again from the
      // backend. Never from what the update was handed: anybody can call it.
      if (trigger === 'update' && typeof token.id === 'string') {
        const role = await currentRole(token.id);
        if (role) token.role = role;
      }
      return token;
    },
    async session({ session, token }) {
      if (session.user) {
        (session.user as any).role = token.role;
        (session.user as any).id = token.id;
      }
      return session;
    },
  },
  pages: {
    signIn: '/login',
  },
});
