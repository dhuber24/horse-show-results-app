/**
 * Where somebody goes once they have accepted an invite from My Organizations
 * (migration 218): staff to the shows they now work, with a note naming the
 * company they joined; crew to their own home, where the shows they are
 * assigned to will appear.
 */
export function joinedLanding(role: string | null | undefined, companyId: string): string {
  if (role === 'SCRIBE') return '/scribe';
  if (role === 'GATE_STEWARD') return '/gate';
  return `/admin/shows?joined=${encodeURIComponent(companyId)}`;
}

/** The role an invite makes somebody, in the words the screens use. */
export const INVITE_ROLE_NAMES: Record<string, string> = {
  SHOW_MANAGER: 'show manager',
  SHOW_SECRETARY: 'show secretary',
  SCRIBE: 'scribe',
  GATE_STEWARD: 'gate steward',
};

export function withArticle(noun: string): string {
  return `${/^[aeiou]/i.test(noun) ? 'an' : 'a'} ${noun}`;
}
