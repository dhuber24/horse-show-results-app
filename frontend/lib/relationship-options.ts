/**
 * How the rider is entitled to show a horse they may not own, asked where a
 * division's Show Rules require it (Entry Requirements, migration 225).
 * Mirrors `RELATIONSHIP_OPTIONS` in `backend/division_requirements.py`.
 *
 * Somebody whose relationship is not on the list has to pick something untrue,
 * which is worse than a blank, because the entry then reads as answered.
 * Grouped rather than flat: thirty options in one ungrouped select is a
 * scroll, not a choice.
 *
 * "Leased horse" is here because a lease is how many riders show a horse they
 * do not own, and this field is the only place an entry can say so. It is not a
 * lease record.
 */
export const RELATIONSHIP_OPTION_GROUPS = [
  {
    label: 'The exhibitor',
    options: ['Self', 'Leased horse'],
  },
  {
    label: 'Immediate family',
    options: ['Spouse', 'Mother', 'Father', 'Son', 'Daughter', 'Brother', 'Sister', 'Grandparent', 'Grandchild'],
  },
  {
    label: 'Step and half relations',
    options: [
      'Stepparent',
      'Stepchild',
      'Stepbrother',
      'Stepsister',
      'Half-brother',
      'Half-sister',
      'Step-grandparent',
    ],
  },
  {
    label: 'In-laws',
    options: ['Father-in-law', 'Mother-in-law', 'Brother-in-law', 'Sister-in-law', 'Son-in-law', 'Daughter-in-law'],
  },
  {
    label: 'Extended family',
    options: ['Aunt', 'Uncle', 'Niece', 'Nephew'],
  },
  {
    label: 'Other',
    options: ['Legal ward', 'Family-owned farm or ranch', 'Family-owned corporation'],
  },
] as const;

/** Flat list, for anything that needs to check a value rather than offer one. */
export const RELATIONSHIP_OPTIONS: readonly string[] = RELATIONSHIP_OPTION_GROUPS.flatMap((g) => g.options);

/**
 * What a class's division asks of an entry (Show Rules, Entry Requirements,
 * migration 225), as both entry screens receive it on the class: null when it
 * asks nothing. Mirrors `requirements_summary` in
 * `backend/division_requirements.py`.
 */
export type ClassRequirements = {
  requires_relationship_to_owner: boolean;
  attestation_text: string | null;
  required_card: string | null;
} | null;

/** The one kind of signed statement there is: the division's own. */
export const STATEMENT_KIND = 'division_statement';
