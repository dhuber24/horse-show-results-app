/**
 * The breed associations and clubs whose shows an organization puts on
 * (migration 251, the owner's request, 2026-12-28; `backend/company_associations.py`):
 * its answers on My Organizations, and what it is offered by them.
 *
 * Today that is each one's divisions, events and classes, on the organization's
 * Divisions & Events page, and what Step 1 of each new show starts with. The show
 * rules and points systems GaitDesk is to have for each association are offered by
 * the same answers.
 */

/** The owner's own words. */
export const SHOWS_QUESTION = 'What type of Breed/Club shows does your organization put on?';

/** The same question of one show, on its Step 1, which starts with the
 *  organization's answers (2026-12-29). */
export const SHOW_QUESTION = 'What type of Breed/Club show is this?';

/** One of the answers, as an organization's Show Rules carry it
 *  (`GET /my-company/{id}/show-rules`). */
export type CompanyAssociation = {
  /** "APHA". */
  code: string;
  name: string;
  association_type: 'breed' | 'club';
  /** Whether GaitDesk has its divisions, events and classes to pick from yet. */
  offered: boolean;
  /** Its classes have codes, which a show under it gets. A club's never do. */
  gives_codes: boolean;
};

/** The ones there is something of to pick from, breed associations first. */
export const offeredAssociations = (page: { associations?: CompanyAssociation[] }): CompanyAssociation[] =>
  (page.associations ?? []).filter((a) => a.offered);

export const inWords = (names: string[]) =>
  names.length < 2 ? names.join('') : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`;

/** "APHA’s list", or "your associations’ lists" for more than one. */
export const listsOf = (codes: string[]) => (codes.length === 1 ? `${codes[0]}’s list` : 'your associations’ lists');

/** What the Divisions & Events page says over its lists, by the organization's
 *  answers: the first two sentences are the owner's own words (2026-12-28), then
 *  what each show starts with (`backend/company_list_sources.py`), and whose names
 *  GaitDesk does not have to pick from yet. Null where it has given no answer. */
export function showsLine(associations: CompanyAssociation[]): string | null {
  if (associations.length === 0) return null;
  const notYet = associations.filter((a) => !a.offered).map((a) => `${a.code}’s`);
  return [
    `This organization puts on ${inWords(associations.map((a) => a.code))} shows.`,
    'The Divisions, Events, and Classes configuration below will be used for all shows you put on for this Organization.',
    'Each new show starts with the ones from the breed associations and clubs checked on its Step 1, plus your own. An Open show with no clubs starts with just your own.',
    notYet.length > 0 &&
      `GaitDesk does not have ${inWords(notYet)} divisions, events and classes to pick from yet, so add your own.`,
  ]
    .filter(Boolean)
    .join(' ');
}
