/**
 * A division's rider ages, as the desk's entry form checks them before the press.
 *
 * The rule is `backend/division_ages.py`'s: wherever a division's ages are
 * typed, a rider outside them -- counted on the day the division names -- is
 * refused, and so is a rider with no date of birth on file. The desk is sent
 * each class's ages and that day (`age_rule`), works the age out here from the
 * date of birth it already holds, and greys the class out with the reason. The
 * office may still enter them: the refusal it then gets is one it may override.
 */
import type { AgeBasis } from '@/lib/show-rules';
import { ageOn } from '@/lib/minor';

/** A class's rider ages at this show (`ShowDeskAgeRuleOut`). */
export type DeskAgeRule = {
  age_min: number | null;
  age_max: number | null;
  /** The day a rider's age is counted on, "2027-01-01". */
  counted_on: string;
  /** How it is counted: `calendar_year` is the age turned in the show's year. */
  age_as_of?: AgeBasis;
  /** "for riders aged 14 to 18 on January 1, 2027". */
  words: string;
};

/**
 * Why `name` may not be entered in a class of `division`, or null: within its
 * ages, or it has none. "The Youth division is for riders aged 14 to 18 on
 * January 1, 2027. Sam Reed is 13 then."
 */
export function ageMismatch(
  rule: DeskAgeRule | null | undefined,
  dateOfBirth: string | null | undefined,
  name: string,
  division: string | null | undefined,
): string | null {
  if (!rule) return null;
  const which = division ? `The ${division} division` : 'This division';
  const age = dateOfBirth ? ageOn(dateOfBirth, rule.counted_on) : null;
  if (age === null) return `${which} is ${rule.words}. ${name} has no date of birth on file.`;
  if ((rule.age_min == null || age >= rule.age_min) && (rule.age_max == null || age <= rule.age_max)) return null;
  const then = rule.age_as_of === 'calendar_year' ? `turns ${age} in ${rule.counted_on.slice(0, 4)}` : `is ${age} then`;
  return `${which} is ${rule.words}. ${name} ${then}.`;
}
