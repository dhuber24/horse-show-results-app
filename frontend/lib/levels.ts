/**
 * Levels (migration 240): an exhibitor's and a horse's own answers to "are you
 * eligible for this level, in this class, this year?", as AQHA's Find Your
 * Level shows them. Self-reported and never checked — GaitDesk records what
 * people say, and a show office's own rules may read it later.
 *
 * The questions come from the association's own class list
 * (`backend/class_levels.py`): Rookie (any division), and Level 1 and Level 2
 * in a division, for the exhibitor; Rookie, Level 1 and Level 2 for the horse.
 * Level 3 is never asked — anybody may enter it.
 *
 * "Levels" is the everyday word. A heading gives the association's own name for
 * them (`eligibility_name`, migration 245): AQHA's Skill Level.
 */

export type LevelName = 'rookie' | 'level_1' | 'level_2';
export type LevelSubject = 'exhibitor' | 'horse';

export const LEVEL_ORDER: LevelName[] = ['rookie', 'level_1', 'level_2'];
export const LEVEL_LABELS: Record<LevelName, string> = {
  rookie: 'Rookie',
  level_1: 'Level 1',
  level_2: 'Level 2',
};

export interface LevelQuestion {
  /** Null on a Rookie question and on every horse question. */
  division: string | null;
  class_key: string;
  class_name: string;
  level: LevelName;
}

export interface LevelAnswer extends LevelQuestion {
  eligible: boolean;
  reported_at?: string | null;
}

export interface AssociationLevels {
  association_id: string;
  association_code: string;
  association_name: string;
  eligibility_name?: string | null;
  questions: LevelQuestion[];
  answers: LevelAnswer[];
}

export interface LevelsResponse {
  show_year: number;
  years: number[];
  can_edit: boolean;
  associations: AssociationLevels[];
}

/** One cell: a question, wherever it is asked from. */
export function cellKey(q: { division: string | null; class_key: string; level: LevelName }): string {
  return `${q.division ?? ''}|${q.class_key}|${q.level}`;
}

/** One line of a grid: a class, in one division for an exhibitor. Its Rookie
 *  cell is the class's one Rookie question, shared by every division's line,
 *  since Rookie counts every division (SHW252.1). `rookie_only` is the class's
 *  line with no division, holding just that question: it shows a Rookie answer
 *  while no division's line is shown. */
export interface GridRow {
  key: string;
  class_key: string;
  class_name: string;
  division: string | null;
  cells: Partial<Record<LevelName, LevelQuestion>>;
  rookie_only?: boolean;
}

const DIVISION_ORDER = ['Amateur', 'Youth', 'Open'];

function divisionRank(division: string | null): number {
  const i = division ? DIVISION_ORDER.indexOf(division) : -1;
  return i === -1 ? DIVISION_ORDER.length : i;
}

/** Every line a list's questions can fill, sorted by class then division. */
export function gridRows(questions: LevelQuestion[]): GridRow[] {
  const byClass = new Map<string, LevelQuestion[]>();
  for (const q of questions) {
    const list = byClass.get(q.class_key) ?? [];
    list.push(q);
    byClass.set(q.class_key, list);
  }
  const rows: GridRow[] = [];
  for (const [classKey, qs] of byClass) {
    const rookie = qs.find((q) => q.level === 'rookie' && q.division === null);
    const divisions = Array.from(new Set(qs.filter((q) => q.division !== null).map((q) => q.division as string)));
    const className = qs[0].class_name;
    if (divisions.length === 0) {
      const cells: GridRow['cells'] = {};
      for (const q of qs) cells[q.level] = q;
      rows.push({ key: `|${classKey}`, class_key: classKey, class_name: className, division: null, cells });
      continue;
    }
    for (const division of divisions) {
      const cells: GridRow['cells'] = {};
      if (rookie) cells.rookie = rookie;
      for (const q of qs) if (q.division === division) cells[q.level] = q;
      rows.push({ key: `${division}|${classKey}`, class_key: classKey, class_name: className, division, cells });
    }
    if (rookie) {
      rows.push({
        key: `|${classKey}`,
        class_key: classKey,
        class_name: className,
        division: null,
        cells: { rookie },
        rookie_only: true,
      });
    }
  }
  return sortRows(rows);
}

function sortRows(rows: GridRow[]): GridRow[] {
  return rows.sort(
    (a, b) => a.class_name.localeCompare(b.class_name) || divisionRank(a.division) - divisionRank(b.division),
  );
}

/** The lines to show, and the ones "Add a class" offers. A division's line is
 *  shown for an answer of its own division, or once added: the Rookie cell it
 *  shares says nothing about the division, and a Rookie answer alone would put
 *  an amateur on the Youth line too. A Rookie answer with no division's line
 *  shown sits on the class's own line. */
export function visibleRows(
  rows: GridRow[],
  isAnswered: (q: LevelQuestion) => boolean,
  added: string[],
): { visible: GridRow[]; addable: GridRow[] } {
  const own = (row: GridRow) =>
    (Object.entries(row.cells) as [LevelName, LevelQuestion | undefined][]).some(
      ([level, q]) => q !== undefined && (row.division === null || level !== 'rookie') && isAnswered(q),
    );
  const shown = rows.filter((row) => !row.rookie_only && (own(row) || added.includes(row.key)));
  const classesShown = new Set(shown.map((row) => row.class_key));
  const rookieLines = rows.filter((row) => row.rookie_only && !classesShown.has(row.class_key) && own(row));
  const visible = sortRows([...shown, ...rookieLines]);
  const addable = rows.filter((row) => !row.rookie_only && !shown.includes(row));
  return { visible, addable };
}

/** "Amateur Western Pleasure", "Western Pleasure". */
export function rowLabel(row: { division: string | null; class_name: string }): string {
  return row.division ? `${row.division} ${row.class_name}` : row.class_name;
}

// ── At registration ──────────────────────────────────────────────────────────

/** What a class asks, from the registration preview (`classes[].levels`). */
export interface ClassLevels {
  association_id: string;
  association_code: string;
  eligibility_name?: string | null;
  level: LevelName;
  division: string;
  class_key: string;
  class_name: string;
  asks_exhibitor: boolean;
  asks_horse: boolean;
}

/** An answer this show's copy or a profile already holds (`levels.answers`). */
export interface KnownLevelAnswer {
  association_id: string;
  subject: LevelSubject;
  horse_id: string | null;
  division: string | null;
  class_key: string;
  level: LevelName;
  eligible: boolean;
  source: string;
}

export interface RegistrationQuestion {
  association_id: string;
  association_code: string;
  eligibility_name?: string | null;
  subject: LevelSubject;
  horse_id: string | null;
  division: string | null;
  class_key: string;
  class_name: string;
  level: LevelName;
}

export function questionKey(q: {
  association_id: string;
  subject: LevelSubject;
  horse_id: string | null;
  division: string | null;
  class_key: string;
  level: LevelName;
}): string {
  return [q.association_id, q.subject, q.horse_id ?? '', q.division ?? '', q.class_key, q.level].join('|');
}

/** The questions these classes ask about this rider and this horse, each once.
 *  Mirrors `questions_for` in `backend/class_levels.py`. */
export function entryQuestions(
  classes: { levels?: ClassLevels | null }[],
  horseId: string | null,
): RegistrationQuestion[] {
  const out = new Map<string, RegistrationQuestion>();
  for (const cls of classes) {
    const lv = cls.levels;
    if (!lv) continue;
    const base = {
      association_id: lv.association_id,
      association_code: lv.association_code,
      eligibility_name: lv.eligibility_name,
      class_key: lv.class_key,
      class_name: lv.class_name,
      level: lv.level,
    };
    if (lv.asks_exhibitor) {
      const q: RegistrationQuestion = {
        ...base,
        subject: 'exhibitor',
        horse_id: null,
        division: lv.level === 'rookie' ? null : lv.division,
      };
      out.set(questionKey(q), q);
    }
    if (lv.asks_horse && horseId) {
      const q: RegistrationQuestion = { ...base, subject: 'horse', horse_id: horseId, division: null };
      out.set(questionKey(q), q);
    }
  }
  return Array.from(out.values());
}

/** The questions nothing on file answers yet: what registration asks. */
export function unansweredQuestions(
  questions: RegistrationQuestion[],
  known: KnownLevelAnswer[],
): RegistrationQuestion[] {
  const answered = new Set(known.map(questionKey));
  return questions.filter((q) => !answered.has(questionKey(q)));
}

/** The question as the rider reads it. */
export function questionText(q: RegistrationQuestion, horseName: string | null, year: number): string {
  const where = q.division ? `${q.division} ${q.class_name}` : q.class_name;
  const who = q.subject === 'horse' ? (horseName ?? 'this horse') : 'you';
  const verb = q.subject === 'horse' ? 'Is' : 'Are';
  return `${verb} ${who} eligible for ${q.association_code} ${LEVEL_LABELS[q.level]} in ${where} for ${year}?`;
}

// ── On the desk ──────────────────────────────────────────────────────────────

/** One answer on a show's copy, as the desk reads it. */
export interface ShowLevelAnswer {
  association_id: string;
  association_code: string | null;
  eligibility_name?: string | null;
  subject: LevelSubject;
  horse_id: string | null;
  horse_name: string | null;
  division: string | null;
  class_key: string;
  class_name: string;
  level: LevelName;
  eligible: boolean;
  /** `profile`: copied from a profile; `registration`: answered while entering. */
  source: string;
  reported_by_name: string | null;
  reported_at: string | null;
}

/** "Amateur Western Pleasure Level 1: Yes". */
export function answerLine(a: { division: string | null; class_name: string; level: LevelName; eligible: boolean }): string {
  return `${rowLabel(a)} ${LEVEL_LABELS[a.level]}: ${a.eligible ? 'Yes' : 'No'}`;
}
