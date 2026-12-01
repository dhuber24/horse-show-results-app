/**
 * The show's Horses & Riders rules (migration 210), as the setup step, the
 * class pickers and the setup checklist need them. `backend/horse_rider_rules.py`
 * is what both entry doors enforce; nothing here refuses anything.
 *
 * Two rules — horses per rider, riders per horse — each answered with no rule
 * or a number by division, by event (discipline), or by both. A horse is shown
 * once in each class, except the classes a show lets it into more than once
 * (migration 213).
 */

type ClassLike = {
  score_type?: string | null;
  team_size?: number | null;
  class_name?: string | null;
  discipline_name?: string | null;
};

/** `teams.TEAM_SIZE_MIN` */
const TEAM_SIZE_MIN = 2;

// "Longe Line", "Yearling Longe Line", WSCA's "Longeline", and "lunge".
const LONGE_LINE = /\b(longe|lunge)/i;

/** Whether one rider may enter this class on more than one horse: an
 *  individually worked class (pattern or timed, not a team or Longe Line
 *  class), or any class scored as a pattern. Mirrors `rides_several_horses`. */
export function ridesSeveralHorses(c: ClassLike): boolean {
  const team = (c.team_size ?? 0) >= TEAM_SIZE_MIN;
  const longe = [c.class_name, c.discipline_name].some((text) => text && LONGE_LINE.test(text));
  const individual = !team && !longe && (c.score_type === 'pattern' || c.score_type === 'time');
  return individual || c.score_type === 'pattern';
}

/** How a rule is answered: no rule, or a number by division, by event, or both. */
export type RuleMode = 'none' | 'division' | 'discipline' | 'division_discipline';
export type RuleName = 'horses_per_rider' | 'riders_per_horse';

/** The two answers, as the show payload carries them (`horse_rider_rules`),
 *  and whether some classes take a horse more than once (migration 213). */
export type HorseRiderSummary = Record<RuleName, RuleMode> & { horse_more_than_once?: boolean };

/** A refusal from an entry door under these rules, and whether the desk may
 *  enter anyway. */
export function horseRiderRefusal(detail: unknown): { message: string; overridable: boolean } | null {
  const d = detail as { code?: string; message?: string; overridable?: boolean } | null;
  if (!d || typeof d !== 'object' || d.code !== 'HORSE_RIDER_RULE') return null;
  return { message: d.message ?? "That entry breaks this show's horse and rider rules.", overridable: Boolean(d.overridable) };
}

const BY: Record<Exclude<RuleMode, 'none'>, string> = {
  division: 'by division',
  discipline: 'by event',
  division_discipline: 'by division and event',
};

/** The step's line on the setup checklist. */
export function rulesHint(rules: HorseRiderSummary | null): string {
  if (!rules) return 'Not answered yet — how many horses a rider may show, and how many riders a horse.';
  const part = (mode: RuleMode, what: string) => (mode === 'none' ? `no ${what} rule` : `${what} ${BY[mode]}`);
  const text = `${part(rules.horses_per_rider, 'horses per rider')}; ${part(rules.riders_per_horse, 'riders per horse')}.`;
  const again = rules.horse_more_than_once ? ' A horse may go more than once in some classes.' : '';
  return text.charAt(0).toUpperCase() + text.slice(1) + again;
}
