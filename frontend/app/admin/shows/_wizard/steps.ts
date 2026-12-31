import type { StepDef, WizardStepKey } from './WizardStepper';
import type { HorseRiderSummary } from '@/lib/horse-rider-rules';
import type { Judging } from '@/lib/show-rules';

/**
 * What the office can say does not apply to this show (migration 154) — one key
 * per skippable step, plus the second feature of each step that sets up two:
 * `sidepots` (Futurities & Side Pots) and `highpoint` (Scoring, beside the
 * judge cards). Mirrors `SKIPPABLE_STEPS` in
 * `backend/routers/show_setup.py`, which refuses any other key. Basics,
 * Divisions, Events & Classes, Paperwork and the Show Bill have none: a show
 * cannot do without them. Nor has Club Fees & Classes: Step 1 says whether
 * the show has a club, and that step folds away by itself when it has none.
 */
export type SkipKey = WizardStepKey | 'sidepots' | 'highpoint';

/** A feature with a tile of its own on the show dashboard, greyed out there
 *  once the office declines it in setup. */
export type DeclinableFeature = 'futurities' | 'sidepots' | 'highpoint';

/** The keys a step records when it is skipped as a whole. Futurities & Side
 *  Pots and Scoring are two features each, declined one at a time on the step
 *  itself; skipping the whole step declines both. */
const STEP_SKIP_KEYS: Partial<Record<WizardStepKey, SkipKey[]>> = {
  judges: ['judges'],
  lodging: ['lodging'],
  futurities: ['futurities', 'sidepots'],
  fees: ['fees'],
  judgecards: ['judgecards', 'highpoint'],
};

export function skipKeysFor(step: WizardStepKey): SkipKey[] {
  return STEP_SKIP_KEYS[step] ?? [];
}

/**
 * A step's name without its number — the tab's badge and the step's own title
 * already carry that.
 *
 * It lives here rather than beside the tab bar that uses it because `StepLayout`
 * is a server component and `WizardStepper` is a client one: exporting a plain
 * function from a `'use client'` module and calling it on the server is a
 * runtime error, not a type error, so nothing catches it until the page renders.
 */
export function stepName(label: string): string {
  return label.replace(/^\d+\.\s*/, '');
}

export type WizardStepsInput = {
  showId: string;
  /** Both registration questions answered — the last day to sign up online and
   *  how late exhibitors change their own classes (migration 159). What Basics
   *  ticks on: everything else on it has an answer from the moment the show
   *  exists, and these two are required to publish. Optional so a screen with no
   *  show yet (`/admin/shows/new`) need not pass it. */
  registrationAnswered?: boolean;
  judgeCount: number;
  /** The clubs that sanction the show, picked on Step 1 (2026-12-29), and how
   *  many of them approve at least one class yet. */
  clubCount: number;
  approvingClubCount: number;
  lodgingFeeCount: number;
  /** Whether it has a stall period, which is what gives a show the day its stalls
   *  open. The Lodging step adds a *Full show* one unless it is skipped (2026-12-30).
   *  Optional so a screen with no show yet need not pass it. */
  hasStallPeriod?: boolean;
  feesCount: number;
  /** The show's own divisions and events (disciplines), the importer's
   *  "Unassigned" placeholder left out. Every class is in one of
   *  each. */
  divisionCount: number;
  eventCount: number;
  /** Classes on the schedule. Building them is the biggest job in setting up a
   *  show, so it is in the wizard rather than an errand you are expected to
   *  remember from the dashboard. */
  classCount: number;
  /** The show's Horses & Riders answers (`horse_rider_rules` on the show
   *  payload, migration 210): null until the show saves them. Optional so a
   *  screen with no show yet (`/admin/shows/new`) need not pass it. */
  horseRiderRules?: HorseRiderSummary | null;
  /** The show's Judging & Results rules (migration 225), for the Show Rules
   *  step's line on the setup checklist. */
  judging?: Judging | null;
  /** Futurity programmes on this show. Optional — most shows run none — but it
   *  is a step rather than a dashboard errand because a futurity is set up
   *  *while* the show is, and because the alternative was a single "futurity
   *  fee" box in the fees step that could not describe one. */
  futurityCount: number;
  /** Side pots on this show. They share the Futurities step: a pot, like a
   *  futurity, is a set of classes with money of its own, decided before the
   *  show runs, and a show that runs none should be able to say so once rather
   *  than carry a Side Pots tile that looks like forgotten work. */
  sidePotCount: number;
  /** Classes a judge marks on a card — `pattern` and `time`. A rail class is
   *  placed, not scored, and has nothing for the Judge Cards step to ask about. */
  scoredClassCount: number;
  /** How many of those actually carry a `judging_system_id`. */
  cardedClassCount: number;
  /** Classes whose card type somebody chose on the Scoring step (migration 155)
   *  rather than left to the default the discipline implies. */
  scoringChosenCount: number;
  /** How many classes are placed by each card type, derived defaults included —
   *  what the setup hub reports for the Scoring step. */
  cardTypeCounts: Record<'placing' | 'scored' | 'equitation' | 'timed', number>;
  /** Whether the show has a points chart for its high point. It shares the
   *  Scoring step with the judge cards: both are how a posted class turns into
   *  a result, and the chart is set up once, before the show, like the cards. */
  highPointChosen: boolean;
  /** How many kinds of health paper this show makes a horse arrive with —
   *  Coggins, a CVI, vaccination records. Never zero in practice unless the
   *  show has deliberately turned Coggins off, which is why the Paperwork step
   *  does not tick on a count. It is here so the hub can say what is required
   *  rather than only that the step exists. */
  healthPaperCount: number;
  /** Whether the show's bill is a bill yet — the generated one has classes on
   *  it, or the show uploaded its own file. Not "has the manager visited this
   *  step": every show has a generated bill by default, so a step that went
   *  green on arrival would say nothing. */
  showbillReady: boolean;
  /** What the office said does not apply (migration 154). Only counted while
   *  the step is also empty — see `skipped` in `buildSteps`. Optional so a
   *  screen with no show yet (`/admin/shows/new`) need not pass it. */
  skippedSteps?: SkipKey[];
};

export function buildSteps({
  showId,
  registrationAnswered = true,
  judgeCount,
  clubCount,
  approvingClubCount,
  lodgingFeeCount,
  hasStallPeriod = false,
  feesCount,
  divisionCount,
  eventCount,
  classCount,
  horseRiderRules = null,
  futurityCount,
  sidePotCount,
  scoredClassCount,
  cardedClassCount,
  scoringChosenCount,
  highPointChosen,
  showbillReady,
  skippedSteps = [],
}: WizardStepsInput): StepDef[] {
  const skipped = new Set(skippedSteps);
  // Numbered from their position, never by hand: a hand-typed number fell out
  // of step with the flow the first time a step was inserted (the Show Bill
  // read "Step 9" on a tab labelled 10), and every page title reads it from here.
  const steps: Omit<StepDef, 'skipped'>[] = [
    {
      key: 'basic',
      label: 'Basics & Staff',
      href: `/admin/shows/${showId}/edit`,
      done: registrationAnswered,
    },
    {
      key: 'judges',
      label: 'Judges',
      href: `/admin/shows/${showId}/setup/judges`,
      done: judgeCount > 0,
    },
    {
      key: 'lodging',
      label: 'Lodging',
      href: `/admin/shows/${showId}/setup/lodging`,
      done: lodgingFeeCount > 0 || hasStallPeriod,
    },
    // What the show runs, a tab for each, as on its organization's own page. It was
    // two steps, the second the Class Builder, until 2026-12-30: "I want to modify the
    // show setup for Divisions and Events and combine that step with classes". No skip:
    // a show with no classes is not a show, and a class is in a division and an event.
    {
      key: 'divisions',
      label: 'Divisions, Events & Classes',
      href: `/admin/shows/${showId}/setup/divisions-events`,
      done: divisionCount > 0 && eventCount > 0 && classCount > 0,
    },
    // Straight after the schedule, because its rules are about the classes on
    // it and the divisions and events they run in: horses per rider and riders
    // per horse (migration 210), what an entry in each division needs, and how
    // classes are judged and posted (Show Rules, migration 225 — the step was
    // Horses & Riders until then, and keeps that key). No skip: every show has
    // an answer, and "no rules" is one.
    {
      key: 'horses',
      label: 'Show Rules',
      href: `/admin/shows/${showId}/setup/show-rules`,
      done: horseRiderRules != null,
    },
    // After the schedule, not before it: what a club charges is charged on the
    // classes it approves, and there are none to approve until then. Which clubs
    // is Step 1's, beside the breed associations (the owner's request,
    // 2026-12-29); it was the first question here. A club approving no class
    // charges nobody, so the step is done once each approves one.
    {
      key: 'sanctioning',
      label: 'Club Fees & Classes',
      href: `/admin/shows/${showId}/setup/sanctioning`,
      done: clubCount > 0 && approvingClubCount === clubCount,
    },
    // After the classes for the same reason as the clubs' step: a futurity is defined
    // by which classes belong to it, and there is nothing to pick from until
    // the schedule exists. Keeps its own URL because the dashboard reaches it.
    {
      key: 'futurities',
      // Side pots share the step: a pot is a set of classes with money of its
      // own, like a futurity, so it needs the schedule and comes before Fees.
      label: 'Futurities & Side Pots',
      href: `/admin/shows/${showId}/futurities`,
      done: futurityCount > 0 || sidePotCount > 0,
    },
    // After the two steps that price things of their own, so the fees step can
    // show what the clubs and the futurity already charge beside the show's own
    // class fees — one screen with the whole of what an exhibitor will be
    // billed, rather than a fees step that knew nothing about two of the ways a
    // show charges. Also after the schedule, so narrowing a fee to some classes
    // has classes to pick from.
    {
      key: 'fees',
      label: 'Fees',
      href: `/admin/shows/${showId}/setup/fees`,
      done: feesCount > 0,
    },
    // Which card each scored class is marked on. A step of its own rather than
    // a notice at the top of the class list: it is a per-class designation
    // made once the schedule exists, and the screen is also the only place the
    // card shapes are explained — a secretary choosing between three of them
    // needs to see what each asks the judge for.
    {
      key: 'judgecards',
      // The judge cards and the show's points chart: how a posted class is
      // marked, and what its placings are worth on the leaderboard.
      label: 'Scoring',
      href: `/admin/shows/${showId}/classes/judging`,
      // Green once either half has an answer: somebody chose a class's card
      // type or gave one a sheet, or the show has a points chart. Every class
      // has a derived card type from the moment it exists, so "classes exist"
      // would tick the step for every show on arrival and say nothing — the
      // same reasoning that keeps the show bill from ticking itself.
      done: (classCount > 0 && (scoringChosenCount > 0 || cardedClassCount > 0)) || highPointChosen,
    },
    // Before the show bill, which prints the health papers this step turns on —
    // the same reason the clubs and Futurities come before Fees. It is a step
    // at all because a manager building a show looks for "what do I require of
    // an exhibitor?" while they are building it; it keeps its desk address too,
    // because the answer is the desk's standing order and the people who revise
    // it are the people working registration. One screen, two doors.
    {
      key: 'paperwork',
      label: 'Paperwork',
      href: `/admin/shows/${showId}/setup/paperwork`,
      // Always answered: every show requires a negative Coggins from the moment
      // it is created, so there is no un-started state to tick towards. Same
      // reasoning as Basics, and the opposite of the show bill — a tick that
      // would be true of every show on creation has to mean the show genuinely
      // has an answer, not that somebody has visited.
      done: true,
    },
    // Last, because the show bill is what every step before it adds up to — the
    // judges, the clubs, the fees, the class schedule and the papers a horse
    // arrives with, on one sheet. This is where the manager either checks that
    // sheet or hands over the one their club already had printed.
    {
      key: 'showbill',
      label: 'Show Bill',
      href: `/admin/shows/${showId}/setup/showbill`,
      done: showbillReady,
    },
  ];
  return steps.map((step, index) => ({
    ...step,
    label: `${index + 1}. ${step.label}`,
    // A skip counts only while the step is empty: somebody who skipped a step
    // and then set something up on it has changed their mind, and it comes back
    // without their having to undo the skip first. A step of two features is
    // skipped only once both are declined. The clubs' step is never declined: it
    // is set aside while Step 1 has no club.
    skipped:
      step.key === 'sanctioning'
        ? clubCount === 0
        : skipKeysFor(step.key).length > 0 &&
          skipKeysFor(step.key).every((key) => skipped.has(key)) &&
          !step.done,
  }));
}

/** Why a step is set aside, for its tab, the sidebar and the setup page: it was
 *  skipped, or Step 1 says there is nothing for it to ask. */
export function setAsideBecause(step: Pick<StepDef, 'key'>): string {
  return step.key === 'sanctioning' ? 'no club sanctions this show' : 'skipped, not used at this show';
}

/**
 * Where each step lives, without what any of them has on file — enough for the
 * sidebar to tell whether a page is part of setup before it pays for the ten
 * reads `fetchStepCounts` makes. Read from `buildSteps` rather than listed
 * again, so a step added there is a setup page here too.
 */
export function stepHrefs(showId: string): string[] {
  return buildSteps({
    showId,
    judgeCount: 0,
    clubCount: 0,
    approvingClubCount: 0,
    lodgingFeeCount: 0,
    feesCount: 0,
    divisionCount: 0,
    eventCount: 0,
    classCount: 0,
    futurityCount: 0,
    sidePotCount: 0,
    scoredClassCount: 0,
    cardedClassCount: 0,
    scoringChosenCount: 0,
    cardTypeCounts: { placing: 0, scored: 0, equitation: 0, timed: 0 },
    highPointChosen: false,
    healthPaperCount: 0,
    showbillReady: false,
  }).flatMap((step) => (step.href ? [step.href] : []));
}

/** What a step's badge says: a tick, a dash for skipped, or its number. The
 *  tab bar and the sidebar print the same three, so they read the same. */
export function stepBadge(step: StepDef, index: number): string {
  return step.skipped ? '–' : step.done ? '✓' : String(index + 1);
}

/** The hover text that says what the badge means — neither the tick nor the
 *  number says it on its own. */
export function stepStatusTitle(step: StepDef, index: number): string {
  return step.skipped
    ? `Step ${index + 1} — ${setAsideBecause(step)}`
    : step.done
      ? `Step ${index + 1} — set up`
      : `Step ${index + 1} — nothing on file yet`;
}

/**
 * Whether the show declined a feature that has a dashboard tile, and still has
 * none of it — what greys that tile out. Per feature, not per step: a show
 * running a futurity and no side pots declines only the pots.
 */
export function featureDeclined(input: WizardStepsInput, feature: DeclinableFeature): boolean {
  const inUse =
    feature === 'futurities'
      ? input.futurityCount > 0
      : feature === 'sidepots'
        ? input.sidePotCount > 0
        : input.highPointChosen;
  return !inUse && (input.skippedSteps ?? []).includes(feature);
}

/** The setup step that asks about each feature — where a greyed-out tile's
 *  *Change this in setup* link goes. */
export function featureStepHref(showId: string, feature: DeclinableFeature): string {
  return feature === 'highpoint'
    ? `/admin/shows/${showId}/classes/judging`
    : `/admin/shows/${showId}/futurities`;
}

/** "Step 7" — the number a step's title carries, from its position. */
export function stepNumber(steps: StepDef[], key: WizardStepKey): number {
  return steps.findIndex((s) => s.key === key) + 1;
}

/** The nearest step in a direction that has not been skipped — what Back and
 *  Next walk to, so a skipped step is not a stop on the way through. */
export function neighbourStep(
  steps: StepDef[],
  current: WizardStepKey,
  direction: 1 | -1,
): StepDef | null {
  const idx = steps.findIndex((s) => s.key === current);
  if (idx === -1) return null;
  for (let i = idx + direction; i >= 0 && i < steps.length; i += direction) {
    if (!steps[i].skipped) return steps[i];
  }
  return null;
}

export function nextStepHref(
  steps: StepDef[],
  current: WizardStepKey,
): string | null {
  const idx = steps.findIndex((s) => s.key === current);
  if (idx === -1 || idx === steps.length - 1) return null;
  return steps[idx + 1].href;
}
