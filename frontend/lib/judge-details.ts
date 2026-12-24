/** What a judges' directory prints beside a judge's name, email and phone
 *  (migration 241). A judge has as many types and certifications as the
 *  directory lists, in their association's own words; who they are carded
 *  with is `associations`. */
export interface JudgeCertification {
  judge_type: string;
  certification: string | null;
}

export interface JudgeDetails {
  city: string | null;
  state: string | null;
  country: string | null;
  certifications: JudgeCertification[];
}

export type CertificationForm = { judge_type: string; certification: string };

export type JudgeDetailsForm = {
  city: string;
  state: string;
  country: string;
  certifications: CertificationForm[];
};

/** `max` matches `JudgeCreate`. */
export const JUDGE_LOCATION_FIELDS: { key: 'city' | 'state' | 'country'; label: string; max: number }[] = [
  { key: 'city', label: 'City', max: 100 },
  { key: 'state', label: 'State', max: 50 },
  { key: 'country', label: 'Country', max: 100 },
];

/** One empty line, so there is a Type and a Certification box to type in. */
export const EMPTY_JUDGE_DETAILS: JudgeDetailsForm = {
  city: '',
  state: '',
  country: '',
  certifications: [{ judge_type: '', certification: '' }],
};

export function judgeDetailsToForm(judge: JudgeDetails): JudgeDetailsForm {
  return {
    city: judge.city ?? '',
    state: judge.state ?? '',
    country: judge.country ?? '',
    certifications:
      judge.certifications.length > 0
        ? judge.certifications.map((c) => ({ judge_type: c.judge_type, certification: c.certification ?? '' }))
        : EMPTY_JUDGE_DETAILS.certifications,
  };
}

/** What the API is sent: trimmed, a blank box is null, and a line with
 *  nothing in it is left out. */
export function judgeDetailsPayload(form: JudgeDetailsForm): JudgeDetails {
  return {
    city: form.city.trim() || null,
    state: form.state.trim() || null,
    country: form.country.trim() || null,
    certifications: form.certifications
      .map((c) => ({ judge_type: c.judge_type.trim(), certification: c.certification.trim() || null }))
      .filter((c) => c.judge_type || c.certification),
  };
}

/** Why the form can't be saved yet, or null. */
export function judgeDetailsProblem(form: JudgeDetailsForm): string | null {
  return judgeDetailsPayload(form).certifications.some((c) => !c.judge_type)
    ? 'Give each certification a type.'
    : null;
}

/** "Ocala, FL, US" -- whichever parts are on file. */
export function judgeLocation(judge: Pick<JudgeDetails, 'city' | 'state' | 'country'>): string {
  return [judge.city, judge.state, judge.country].filter(Boolean).join(', ');
}

/** "Specialized: Reining", or the type alone -- also where the directory
 *  repeats it, as in "Versatility Ranch Horse / Versatility Ranch Horse". */
export function certificationLabel(c: JudgeCertification): string {
  const covers = c.certification ?? '';
  return !covers || covers.toLowerCase() === c.judge_type.toLowerCase() ? c.judge_type : `${c.judge_type}: ${covers}`;
}

/** Lower case with the accents off, so "sao paulo" finds "SÃO PAULO". */
function fold(text: string): string {
  return text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
}

type SearchableJudge = JudgeDetails & {
  first_name: string;
  last_name: string;
  email: string | null;
  phone: string | null;
  associations: { code: string; name: string }[];
  user_email: string | null;
};

/** The registry's search: every word typed has to appear somewhere on the
 *  judge's record, in any order -- "mitchels allen", "reining ohio". A phone
 *  number is found however it is punctuated. */
export function judgeMatches(judge: SearchableJudge, query: string): boolean {
  const words = fold(query).split(/\s+/).filter(Boolean);
  if (words.length === 0) return true;
  const record = fold(
    [
      judge.first_name,
      judge.last_name,
      judge.email,
      judge.phone,
      judge.city,
      judge.state,
      judge.country,
      judge.user_email,
      ...judge.certifications.flatMap((c) => [c.judge_type, c.certification]),
      ...judge.associations.flatMap((a) => [a.code, a.name]),
    ]
      .filter(Boolean)
      .join('\n'),
  );
  const phone = (judge.phone ?? '').replace(/\D/g, '');
  return words.every((word) => {
    if (record.includes(word)) return true;
    const digits = word.replace(/\D/g, '');
    return digits.length >= 3 && /^[\d().+-]+$/.test(word) && phone.includes(digits);
  });
}
