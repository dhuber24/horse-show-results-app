/**
 * The Horses & Riders rules as the pickers and the setup checklist read them.
 */
import { describe, expect, it } from '@jest/globals';
import { horseRiderRefusal, ridesSeveralHorses, rulesHint } from './horse-rider-rules';

describe('ridesSeveralHorses', () => {
  it('lets one rider show several horses in an individually worked class only', () => {
    expect(ridesSeveralHorses({ score_type: 'time', class_name: 'Barrels' })).toBe(true);
    expect(ridesSeveralHorses({ score_type: 'pattern', class_name: 'Reining' })).toBe(true);
    expect(ridesSeveralHorses({ score_type: 'placement', class_name: 'Western Pleasure' })).toBe(false);
    expect(ridesSeveralHorses({ score_type: 'time', class_name: 'Rescue Race', team_size: 2 })).toBe(false);
    expect(ridesSeveralHorses({ score_type: 'time', class_name: 'Longe Line' })).toBe(false);
  });
});

describe('horseRiderRefusal', () => {
  it('reads the refusal and whether the desk may override it', () => {
    expect(horseRiderRefusal({ code: 'HORSE_RIDER_RULE', message: 'Too many.', overridable: true })).toEqual({
      message: 'Too many.',
      overridable: true,
    });
    expect(horseRiderRefusal({ code: 'HORSE_RIDER_RULE', message: 'Once.' })?.overridable).toBe(false);
  });

  it('ignores anything else', () => {
    expect(horseRiderRefusal('This exhibitor is already entered in this class.')).toBeNull();
    expect(horseRiderRefusal({ code: 'SIDE_POT_REQUIRED', message: 'Buy in.' })).toBeNull();
    expect(horseRiderRefusal(null)).toBeNull();
  });
});

describe('rulesHint', () => {
  it('is a line for the setup checklist', () => {
    expect(rulesHint(null)).toMatch(/^Not answered yet/);
    expect(rulesHint({ horses_per_rider: 'none', riders_per_horse: 'none' })).toBe(
      'No horses per rider rule; no riders per horse rule.',
    );
    expect(rulesHint({ horses_per_rider: 'division', riders_per_horse: 'division_discipline' })).toBe(
      'Horses per rider by division; riders per horse by division and event.',
    );
    expect(rulesHint({ horses_per_rider: 'none', riders_per_horse: 'none', horse_more_than_once: true })).toBe(
      'No horses per rider rule; no riders per horse rule. A horse may go more than once in some classes.',
    );
  });

  it('adds the Judging & Results rules only where one is on', () => {
    const none = { horses_per_rider: 'none', riders_per_horse: 'none' } as const;
    expect(rulesHint(none, { places_required: null, ties_must_be_broken: false })).toBe(
      'No horses per rider rule; no riders per horse rule.',
    );
    expect(rulesHint(none, { places_required: 5, ties_must_be_broken: true })).toBe(
      'No horses per rider rule; no riders per horse rule. 5 places required before a class is posted; ties must be broken.',
    );
    expect(rulesHint(null, { places_required: null, ties_must_be_broken: true })).toMatch(
      /^Not answered yet.* No places required; ties must be broken\.$/,
    );
  });
});
