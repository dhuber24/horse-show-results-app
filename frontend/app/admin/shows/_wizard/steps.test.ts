import { describe, expect, it } from '@jest/globals';
import { buildSteps, setAsideBecause, type WizardStepsInput } from './steps';

const NOTHING_YET: WizardStepsInput = {
  showId: 's1',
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
};
const clubStep = (counts: Partial<WizardStepsInput>) => {
  const { done, skipped, label } = buildSteps({ ...NOTHING_YET, ...counts }).find((s) => s.key === 'sanctioning')!;
  return { done, skipped, label };
};

describe("the clubs' step (2026-12-29: Step 1 picks them)", () => {
  it('is set aside while Step 1 has no club, and says so', () => {
    expect(clubStep({})).toEqual({ label: '6. Club Fees & Classes', done: false, skipped: true });
    expect(setAsideBecause({ key: 'sanctioning' })).toBe('no club sanctions this show');
    expect(setAsideBecause({ key: 'lodging' })).toBe('skipped, not used at this show');
  });

  it('is there for a show with a club, and done once each one approves a class', () => {
    expect(clubStep({ clubCount: 2 })).toMatchObject({ done: false, skipped: false });
    expect(clubStep({ clubCount: 2, approvingClubCount: 1 })).toMatchObject({ done: false, skipped: false });
    expect(clubStep({ clubCount: 2, approvingClubCount: 2 })).toMatchObject({ done: true, skipped: false });
  });

  it('is there for a show that skipped it before it had a club', () => {
    const skippedSteps = ['sanctioning'] as unknown as WizardStepsInput['skippedSteps'];
    expect(clubStep({ clubCount: 1, skippedSteps })).toMatchObject({ skipped: false });
  });
});

/** The owner, 2026-12-30: "combine that step with classes". */
describe('Divisions, Events & Classes', () => {
  const step = (counts: Partial<WizardStepsInput>) =>
    buildSteps({ ...NOTHING_YET, ...counts }).find((s) => s.key === 'divisions')!;

  it('is one step, and there is no other for the classes', () => {
    expect(step({})).toMatchObject({
      label: '4. Divisions, Events & Classes',
      href: '/admin/shows/s1/setup/divisions-events',
    });
    expect(buildSteps(NOTHING_YET)).toHaveLength(11);
    expect(buildSteps(NOTHING_YET).filter((s) => /class/i.test(s.key))).toEqual([]);
  });

  it('is done once the show has one of each', () => {
    expect(step({ divisionCount: 3, eventCount: 2 }).done).toBe(false);
    expect(step({ divisionCount: 3, eventCount: 2, classCount: 1 }).done).toBe(true);
  });
});
