/** What an association's own judges list says of a judge it has carded
 *  (migration 265): facts of the card, not of the judge. */
export interface JudgeAssociationCard {
  association_id: string;
  judge_number: string | null;
  status: string | null;
  year_approved: number | null;
  shows_judged: number | null;
  /** The date of the list, as YYYY-MM-DD: `shows_judged` is a count on that day. */
  listed_on: string | null;
}

/** The same as a form holds it: a box each, and an empty box is ''. */
export type JudgeCardForm = Record<Exclude<keyof JudgeAssociationCard, 'association_id'>, string>;

export const EMPTY_JUDGE_CARD: JudgeCardForm = {
  judge_number: '',
  status: '',
  year_approved: '',
  shows_judged: '',
  listed_on: '',
};

/** `max` and the ranges match `JudgeCardDetails`. */
export const JUDGE_CARD_FIELDS: {
  key: keyof JudgeCardForm;
  label: string;
  input: React.InputHTMLAttributes<HTMLInputElement>;
}[] = [
  { key: 'judge_number', label: 'Judge number', input: { maxLength: 50 } },
  { key: 'status', label: 'Status', input: { maxLength: 100, placeholder: 'e.g. Provisional' } },
  { key: 'year_approved', label: 'Year approved', input: { type: 'number', min: 1900, max: 2100 } },
  { key: 'shows_judged', label: 'Shows judged', input: { type: 'number', min: 0, max: 100000 } },
  { key: 'listed_on', label: 'As of', input: { type: 'date' } },
];

export function judgeCardsToForm(cards: JudgeAssociationCard[] | undefined): Record<string, JudgeCardForm> {
  return Object.fromEntries(
    (cards ?? []).map((card) => [
      card.association_id,
      {
        judge_number: card.judge_number ?? '',
        status: card.status ?? '',
        year_approved: card.year_approved?.toString() ?? '',
        shows_judged: card.shows_judged?.toString() ?? '',
        listed_on: card.listed_on ?? '',
      },
    ]),
  );
}

/** What the API is sent: the cards still checked, a blank box as null. */
export function judgeCardsPayload(forms: Record<string, JudgeCardForm>, associationIds: string[]): JudgeAssociationCard[] {
  const count = (text: string) => (text.trim() ? Number(text) : null);
  return associationIds
    .filter((id) => forms[id])
    .map((id) => ({
      association_id: id,
      judge_number: forms[id].judge_number.trim() || null,
      status: forms[id].status.trim() || null,
      year_approved: count(forms[id].year_approved),
      shows_judged: count(forms[id].shows_judged),
      listed_on: forms[id].listed_on || null,
    }));
}

/** "No. 8052027 · Active · approved 1981 · 257 shows as of 8/20/2026" --
 *  whichever parts are on file. */
export function judgeCardText(card: JudgeAssociationCard | undefined): string {
  if (!card) return '';
  const [year, month, day] = (card.listed_on ?? '').split('-').map(Number);
  const asOf = year ? ` as of ${month}/${day}/${year}` : '';
  return [
    card.judge_number && `No. ${card.judge_number}`,
    card.status,
    card.year_approved && `approved ${card.year_approved}`,
    card.shows_judged != null && `${card.shows_judged} ${card.shows_judged === 1 ? 'show' : 'shows'}${asOf}`,
  ]
    .filter(Boolean)
    .join(' · ');
}
