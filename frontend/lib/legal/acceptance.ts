/**
 * Agreeing to the Terms when somebody makes their own account (migration 220).
 *
 * The sign-up form sends whether its box was ticked (`accept_terms`); which
 * version that was is stamped here, on the web server, from the Terms the site
 * is publishing -- never taken from the browser, so nobody can claim to have
 * agreed to a different version. Whatever the request said is overwritten.
 */
import { TERMS_EFFECTIVE } from './terms';

export function withTermsVersion(body: unknown): Record<string, unknown> {
  const fields = body && typeof body === 'object' && !Array.isArray(body) ? (body as Record<string, unknown>) : {};
  return { ...fields, terms_version: TERMS_EFFECTIVE };
}
