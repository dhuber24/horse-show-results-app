'use client';

import { Fragment, useId } from 'react';
import type { CertificationForm } from '@/lib/judge-details';

/** A judge's types and certifications, a line for each the directory lists.
 *  Each column is named above its boxes, so a filled one still says what it is.
 *  The examples are AQHA's words; the boxes take any association's. */
export default function JudgeCertificationsInput({
  value,
  onChange,
  nameClass = '',
}: {
  value: CertificationForm[];
  onChange: (lines: CertificationForm[]) => void;
  /** Added to the names, so they look like the rest of the form's. */
  nameClass?: string;
}) {
  const id = useId();
  const set = (index: number, patch: Partial<CertificationForm>) =>
    onChange(value.map((line, i) => (i === index ? { ...line, ...patch } : line)));
  const box = 'border rounded px-3 py-2 text-sm w-full';
  const boxStyle = { borderColor: 'var(--border)', backgroundColor: 'var(--background)' } as const;
  const name = `text-xs font-medium ${nameClass}`;
  const nameStyle = { color: 'var(--text-deep)' } as const;
  const muted = { color: 'var(--muted)' } as const;

  return (
    <fieldset className="space-y-2" aria-describedby={`${id}-help`}>
      <legend className={name} style={nameStyle}>
        Type and certification
      </legend>
      <div id={`${id}-help`} className="text-xs space-y-0.5" style={muted}>
        <p>Type: All-around, Specialized, Versatility Ranch Horse, International or Progressive, for example.</p>
        <p>
          Certification: what the type covers, such as Reining, Cutting or Western Dressage R, or club cards such as
          NSBA, NRHA. Leave it blank if there is none.
        </p>
      </div>
      {value.length > 0 && (
        <div className="grid grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto] items-center gap-2">
          <label htmlFor={`${id}-type-0`} className={`${name} -mb-1`} style={nameStyle}>
            Type
          </label>
          <label htmlFor={`${id}-certification-0`} className={`${name} -mb-1 col-span-2`} style={nameStyle}>
            Certification
          </label>
          {value.map((line, index) => (
            <Fragment key={index}>
              <input
                id={`${id}-type-${index}`}
                aria-label={`Type ${index + 1}`}
                placeholder="e.g. Specialized"
                maxLength={100}
                className={box}
                style={boxStyle}
                value={line.judge_type}
                onChange={(e) => set(index, { judge_type: e.target.value })}
              />
              <input
                id={`${id}-certification-${index}`}
                aria-label={`Certification ${index + 1}`}
                placeholder="e.g. Reining"
                maxLength={200}
                className={box}
                style={boxStyle}
                value={line.certification}
                onChange={(e) => set(index, { certification: e.target.value })}
              />
              <button
                type="button"
                aria-label={`Remove line ${index + 1}`}
                onClick={() => onChange(value.filter((_, i) => i !== index))}
                className="text-sm hover:underline"
                style={muted}
              >
                Remove
              </button>
            </Fragment>
          ))}
        </div>
      )}
      <button
        type="button"
        onClick={() => onChange([...value, { judge_type: '', certification: '' }])}
        className="text-sm hover:underline"
        style={{ color: 'var(--accent)' }}
      >
        + Add a type
      </button>
    </fieldset>
  );
}
