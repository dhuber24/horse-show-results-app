'use client';

import { useId } from 'react';
import type { CertificationForm } from '@/lib/judge-details';

/** A judge's types and certifications, a line for each the directory lists.
 *  The examples are AQHA's words; the boxes take any association's. */
export default function JudgeCertificationsInput({
  value,
  onChange,
}: {
  value: CertificationForm[];
  onChange: (lines: CertificationForm[]) => void;
}) {
  const helpId = useId();
  const set = (index: number, patch: Partial<CertificationForm>) =>
    onChange(value.map((line, i) => (i === index ? { ...line, ...patch } : line)));
  const box = 'border rounded px-3 py-2 text-sm w-full';
  const boxStyle = { borderColor: 'var(--border)', backgroundColor: 'var(--background)' } as const;
  const muted = { color: 'var(--muted)' } as const;

  return (
    <fieldset className="space-y-2" aria-describedby={helpId}>
      <legend className="text-xs font-medium" style={{ color: 'var(--text-deep)' }}>
        Type and certification
      </legend>
      <div id={helpId} className="text-xs space-y-0.5" style={muted}>
        <p>Type: All-around, Specialized, Versatility Ranch Horse, International or Progressive, for example.</p>
        <p>
          Certification: what the type covers, such as Reining, Cutting or Western Dressage R, or club cards such as
          NSBA, NRHA. Leave it blank if there is none.
        </p>
      </div>
      {value.map((line, index) => (
        <div key={index} className="flex items-center gap-2">
          <input
            aria-label={`Type ${index + 1}`}
            placeholder="e.g. Specialized"
            maxLength={100}
            className={box}
            style={boxStyle}
            value={line.judge_type}
            onChange={(e) => set(index, { judge_type: e.target.value })}
          />
          <input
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
            className="text-sm hover:underline shrink-0"
            style={muted}
          >
            Remove
          </button>
        </div>
      ))}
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
