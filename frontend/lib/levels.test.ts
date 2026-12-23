/**
 * Levels (migration 240): the profile grid's lines, and what registration asks.
 *
 * Pinned here: a Rookie answer is one per class whatever the division
 * (SHW252.1), so every division's line shares it; registration asks only what
 * nothing on file answers; and a horse's question names the horse.
 */
import { describe, expect, it } from '@jest/globals';

import {
  answerLine,
  entryQuestions,
  gridRows,
  questionKey,
  questionText,
  unansweredQuestions,
  visibleRows,
  type ClassLevels,
  type LevelQuestion,
} from './levels';

const WP = { class_key: 'WESTERN PLEASURE', class_name: 'Western Pleasure' };
const questions: LevelQuestion[] = [
  { ...WP, division: null, level: 'rookie' },
  { ...WP, division: 'Amateur', level: 'level_1' },
  { ...WP, division: 'Amateur', level: 'level_2' },
  { ...WP, division: 'Youth', level: 'level_1' },
  { class_key: 'VRH RANCH RIDING', class_name: 'VRH Ranch Riding', division: null, level: 'rookie' },
];

describe('gridRows', () => {
  it('gives each division its own line, sharing the class’s Rookie question', () => {
    const rows = gridRows(questions);
    const wp = rows.filter((r) => r.class_key === 'WESTERN PLEASURE' && !r.rookie_only);
    expect(wp.map((r) => r.division)).toEqual(['Amateur', 'Youth']);
    expect(wp[0].cells.rookie).toBe(wp[1].cells.rookie);
    expect(wp[1].cells.level_2).toBeUndefined();
  });

  it('keeps a class asked only about Rookie on one line with no division', () => {
    const vrh = gridRows(questions).filter((r) => r.class_key === 'VRH RANCH RIDING');
    expect(vrh).toHaveLength(1);
    expect(vrh[0].division).toBeNull();
    expect(Object.keys(vrh[0].cells)).toEqual(['rookie']);
  });
});

describe('visibleRows', () => {
  const rows = gridRows(questions);
  const answeredOnly = (...levels: string[]) => (q: LevelQuestion) =>
    q.class_key === 'WESTERN PLEASURE' && levels.includes(`${q.division ?? ''}|${q.level}`);
  const labels = (list: { division: string | null; class_key: string }[]) =>
    list.map((r) => `${r.division ?? '-'} ${r.class_key}`);

  it('shows a Rookie answer once, on the class’s own line, not on every division’s', () => {
    const { visible, addable } = visibleRows(rows, answeredOnly('|rookie'), []);
    expect(labels(visible)).toEqual(['- WESTERN PLEASURE']);
    expect(labels(addable)).toEqual(['- VRH RANCH RIDING', 'Amateur WESTERN PLEASURE', 'Youth WESTERN PLEASURE']);
  });

  it('shows a division’s line for its own answer, carrying the Rookie cell', () => {
    const { visible } = visibleRows(rows, answeredOnly('|rookie', 'Amateur|level_1'), []);
    expect(labels(visible)).toEqual(['Amateur WESTERN PLEASURE']);
    expect(visible[0].cells.rookie).toBeDefined();
  });

  it('shows an added line before anything on it is answered', () => {
    const { visible } = visibleRows(rows, () => false, ['Youth|WESTERN PLEASURE']);
    expect(labels(visible)).toEqual(['Youth WESTERN PLEASURE']);
  });
});

const AQHA = 'aqha-id';
function asks(level: ClassLevels['level'], division: string, extra: Partial<ClassLevels> = {}): { levels: ClassLevels } {
  return {
    levels: {
      association_id: AQHA,
      association_code: 'AQHA',
      level,
      division,
      ...WP,
      asks_exhibitor: true,
      asks_horse: level === 'rookie',
      ...extra,
    },
  };
}

describe('entryQuestions', () => {
  it('asks Rookie of the rider and the horse, with no division', () => {
    const qs = entryQuestions([asks('rookie', 'Amateur')], 'horse-1');
    expect(qs.map((q) => [q.subject, q.division, q.horse_id])).toEqual([
      ['exhibitor', null, null],
      ['horse', null, 'horse-1'],
    ]);
  });

  it('asks one question once, however many ticked classes ask it', () => {
    // Western Pleasure Rookie and Select Western Pleasure Rookie.
    expect(entryQuestions([asks('rookie', 'Amateur'), asks('rookie', 'Amateur')], 'h')).toHaveLength(2);
  });

  it('asks nothing of a class with no levels', () => {
    expect(entryQuestions([{ levels: null }, {}], 'h')).toEqual([]);
  });
});

describe('unansweredQuestions', () => {
  it('leaves out what the show copy or a profile already answers', () => {
    const qs = entryQuestions([asks('rookie', 'Amateur')], 'horse-1');
    const known = [{ ...qs[1], eligible: true, source: 'profile' }];
    expect(unansweredQuestions(qs, known).map(questionKey)).toEqual([questionKey(qs[0])]);
  });
});

describe('the words', () => {
  it('names the horse in a horse’s question', () => {
    const [rider, horse] = entryQuestions([asks('rookie', 'Amateur')], 'horse-1');
    expect(questionText(horse, 'Doc Bar', 2027)).toBe('Is Doc Bar eligible for AQHA Rookie in Western Pleasure for 2027?');
    expect(questionText(rider, 'Doc Bar', 2027)).toBe('Are you eligible for AQHA Rookie in Western Pleasure for 2027?');
  });

  it('puts the division in front of a Level answer', () => {
    expect(answerLine({ ...WP, division: 'Amateur', level: 'level_1', eligible: false })).toBe(
      'Amateur Western Pleasure Level 1: No',
    );
  });
});
