/** What a judges' directory prints beside a judge's name, email and phone. A
 *  judge has any number of types and of certifications, in their association's
 *  own words: two lists, neither needing the other (migration 242). Who they
 *  are carded with is `associations`. */
export interface JudgeDetails {
  city: string | null;
  state: string | null;
  country: string | null;
  judge_types: string[];
  certifications: string[];
}

/** The same as a form holds it: a box each, and an empty box is ''. */
export type JudgeDetailsForm = {
  city: string;
  state: string;
  country: string;
  judge_types: string[];
  certifications: string[];
};

/** `max` matches `JudgeCreate`. */
export const JUDGE_LOCATION_FIELDS: { key: 'city' | 'state' | 'country'; label: string; max: number }[] = [
  { key: 'city', label: 'City', max: 100 },
  { key: 'state', label: 'State', max: 50 },
  { key: 'country', label: 'Country', max: 100 },
];

type JudgeList = 'judge_types' | 'certifications';

/** The two lists, as every screen names them. `max` matches `JudgeCreate`; the
 *  examples are AQHA's words, and the boxes take any association's. */
export const JUDGE_LISTS: {
  key: JudgeList;
  name: string;
  one: string;
  example: string;
  help: string;
  max: number;
}[] = [
  {
    key: 'judge_types',
    name: 'Types',
    one: 'Type',
    example: 'e.g. Specialized',
    help: 'All-around, Specialized, Versatility Ranch Horse, International or Progressive, for example.',
    max: 100,
  },
  {
    key: 'certifications',
    name: 'Certifications',
    one: 'Certification',
    example: 'e.g. Reining',
    help: 'Reining, Cutting or Western Dressage R, for example, or a club card such as NSBA or NRHA.',
    max: 200,
  },
];

/** One empty box in each list, so there is one to type in. */
export const EMPTY_JUDGE_DETAILS: JudgeDetailsForm = {
  city: '',
  state: '',
  country: '',
  judge_types: [''],
  certifications: [''],
};

export function judgeDetailsToForm(judge: JudgeDetails): JudgeDetailsForm {
  const boxes = (list: string[]) => (list.length > 0 ? list : ['']);
  return {
    city: judge.city ?? '',
    state: judge.state ?? '',
    country: judge.country ?? '',
    judge_types: boxes(judge.judge_types),
    certifications: boxes(judge.certifications),
  };
}

/** What the API is sent: trimmed, a blank box is null, and an empty one in a
 *  list is left out. */
export function judgeDetailsPayload(form: JudgeDetailsForm): JudgeDetails {
  const typed = (boxes: string[]) => boxes.map((text) => text.trim()).filter(Boolean);
  return {
    city: form.city.trim() || null,
    state: form.state.trim() || null,
    country: form.country.trim() || null,
    judge_types: typed(form.judge_types),
    certifications: typed(form.certifications),
  };
}

/** "NSBA · Reining" -- one of the lists as a screen prints it. An older backend
 *  sends no types, and pairs for certifications: those print as nothing. */
export function judgeListText(judge: JudgeDetails, list: JudgeList): string {
  return (judge[list] ?? []).filter((text) => typeof text === 'string').join(' · ');
}

/** "Ocala, FL, US" -- whichever parts are on file. */
export function judgeLocation(judge: Pick<JudgeDetails, 'city' | 'state' | 'country'>): string {
  return [judge.city, judge.state, judge.country].filter(Boolean).join(', ');
}
