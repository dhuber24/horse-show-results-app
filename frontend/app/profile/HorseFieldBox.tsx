'use client';

import type { HorseField, HorseForm, Lists } from '@/lib/certificate-read';

const LABELS: Record<HorseField, string> = {
  name: 'Registered name *',
  sex: 'Sex',
  foaling_date: 'Foaling Date',
  sire_name: 'Sire',
  dam_name: 'Dam',
  color_id: 'Color',
  pattern_id: 'Pattern',
};
const HELP: Partial<Record<HorseField, string>> = {
  name: 'This is what the horse is entered and published under.',
  pattern_id: 'A Paint has both — the papers say something like “Bay Tobiano”.',
};
const BOX = 'w-full border rounded px-3 py-2 text-sm';

/** One of the horse's boxes a certificate can fill, on the Horse step and,
 *  with why it is empty, on Missing details. */
export default function HorseFieldBox({ field, form, lists, onChange, why, note }: {
  field: HorseField;
  form: HorseForm;
  lists: Lists;
  onChange: (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => void;
  /** Why it is asked for: the certificate did not give it. */
  why?: string;
  /** What to check about a value a certificate gave. */
  note?: string | null;
}) {
  const id = `horse-${field}`;
  const box = {
    id, name: field, value: form[field], onChange, className: BOX, style: { borderColor: 'var(--border)' },
    'aria-describedby': why || note ? `${id}-note` : undefined,
  };
  const options =
    field === 'sex' ? ['Mare', 'Gelding', 'Stallion'].map((name) => ({ id: name, name }))
      : field === 'color_id' ? lists.colors
        : field === 'pattern_id' ? lists.patterns
          : null;
  return (
    <div className={field === 'name' ? 'col-span-full' : undefined}>
      <label htmlFor={id} className="text-xs block mb-1" style={{ color: 'var(--muted)' }}>{LABELS[field]}</label>
      {options ? (
        <select {...box}>
          <option value="">- Not specified -</option>
          {options.map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}
        </select>
      ) : field === 'foaling_date' ? (
        <input type="date" {...box} />
      ) : (
        <input maxLength={200} placeholder={field === 'name' ? 'Name on the association papers' : 'Registered name'} {...box} />
      )}
      {(why || note) && (
        <p id={`${id}-note`} className="text-xs mt-1" style={{ color: 'var(--warning)' }}>{why || note}</p>
      )}
      {HELP[field] && (
        <p className="text-xs mt-1" style={{ color: 'var(--text-dimmed)' }}>{HELP[field]}</p>
      )}
    </div>
  );
}
