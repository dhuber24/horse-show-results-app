/**
 * What each role a show company invites does in GaitDesk — the Staff tab's
 * *Show Role Details* (My Organizations). Written from what each role can reach, not what
 * it might be called at another show: keep it in step with
 * docs/design/accounts.md's Roles when a role gains or loses a screen.
 */
export type RoleGuide = {
  role: 'SHOW_MANAGER' | 'SHOW_SECRETARY' | 'SCRIBE' | 'GATE_STEWARD';
  name: string;
  /** Which shows they work. */
  works: string;
  /** What they do there, in the screens' words. */
  does: string;
};

export const ROLE_GUIDE: RoleGuide[] = [
  {
    role: 'SHOW_MANAGER',
    name: 'Show Manager',
    works: 'Every show the organization runs.',
    does:
      'Sets up the organization’s shows and runs them: dates, classes, fees and who works each show. Can do anything in the show office, from the registration desk to results, and runs the organization here on My Organizations — its details, staff, show settings and plan. Can create more organizations, and delete one that isn’t needed.',
  },
  {
    role: 'SHOW_SECRETARY',
    name: 'Show Secretary',
    works: 'Every show the organization runs.',
    does:
      'Runs the show office: entries, the registration desk, back numbers, payments and results. Can set up shows too, and has the same My Organizations access as a show manager. Only a show secretary can be named as a show’s secretary or hold an AQHA show secretary certification.',
  },
  {
    role: 'SCRIBE',
    name: 'Scribe',
    works: 'Only the shows you assign them to, in each show’s setup under Basics & Staff.',
    does:
      'Sits with the judge and enters the placings and scores for each class from the scribe screen, on a phone or tablet.',
  },
  {
    role: 'GATE_STEWARD',
    name: 'Gate Steward',
    works: 'Only the shows you assign them to, in each show’s setup under Basics & Staff.',
    does:
      'Runs the in-gate from the gate screen: sets each class’s order of go, checks riders in or marks them no-shows, and starts each class as it goes into the ring.',
  },
];
