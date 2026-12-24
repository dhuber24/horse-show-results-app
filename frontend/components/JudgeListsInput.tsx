'use client';

import { useId } from 'react';
import { JUDGE_LISTS, type JudgeDetailsForm } from '@/lib/judge-details';

type Lists = Pick<JudgeDetailsForm, 'judge_types' | 'certifications'>;

/** A judge's types, then their certifications: two lists, each added to on its
 *  own. One under the other and never side by side, where a type would read as
 *  going with the certification next to it. */
export default function JudgeListsInput({
  value,
  onChange,
  nameClass = '',
  boxClass = '',
}: {
  value: Lists;
  /** Given the list that changed, and only that one. */
  onChange: (changed: Partial<Lists>) => void;
  /** Added to the names and the boxes, so they look like the rest of the form's. */
  nameClass?: string;
  boxClass?: string;
}) {
  const id = useId();
  const muted = { color: 'var(--muted)' } as const;

  return JUDGE_LISTS.map(({ key, name, one, example, help, max }) => {
    const boxes = value[key];
    const set = (next: string[]) => onChange({ [key]: next });
    return (
      <fieldset key={key} className="space-y-2" aria-describedby={`${id}-${key}`}>
        <legend className={`text-xs font-medium ${nameClass}`} style={{ color: 'var(--text-deep)' }}>
          {name}
        </legend>
        <p id={`${id}-${key}`} className="text-xs" style={muted}>
          {help}
        </p>
        {boxes.map((text, index) => (
          <div key={index} className="flex items-center gap-2 sm:w-1/2 sm:pr-1.5">
            <input
              aria-label={`${one} ${index + 1}`}
              placeholder={example}
              maxLength={max}
              className={`flex-1 min-w-0 border rounded px-3 text-sm ${boxClass}`}
              style={{ borderColor: 'var(--border)' }}
              value={text}
              onChange={(e) => set(boxes.map((box, i) => (i === index ? e.target.value : box)))}
            />
            <button
              type="button"
              aria-label={`Remove ${one.toLowerCase()} ${index + 1}`}
              onClick={() => set(boxes.filter((_, i) => i !== index))}
              className="text-sm hover:underline shrink-0"
              style={muted}
            >
              Remove
            </button>
          </div>
        ))}
        <button
          type="button"
          onClick={() => set([...boxes, ''])}
          className="text-sm hover:underline"
          style={{ color: 'var(--accent)' }}
        >
          + Add a {one.toLowerCase()}
        </button>
      </fieldset>
    );
  });
}
