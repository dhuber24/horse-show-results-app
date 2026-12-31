'use client';

import { ClassCodeBox } from '@/components/ClassCodes';
import type { ClassCatalog } from '@/lib/class-catalogs';
import { hashLabel } from '@/lib/class-number';
import { classIs } from '@/lib/class-whose';
import type { ShowClass, ShowRing } from '@/lib/show-schedule';
import { TEAM_SIZE_CHOICES, teamSizeLabel } from '@/lib/teams';
import { whoseOption, type Whose } from '@/lib/whose';
import type { ClassPatch } from './useClassChanges';

const field = { borderColor: 'var(--border)', backgroundColor: 'var(--surface)', color: 'var(--foreground)' };
const select = 'rounded border px-1 py-0.5 disabled:opacity-50';
const muted = { color: 'var(--muted)' };

/** The sizes offered, and one set elsewhere that is not among them. */
const teamSizes = (now: number | null | undefined): number[] =>
  [...new Set<number>([...TEAM_SIZE_CHOICES, ...(now && now >= 2 ? [now] : [])])].sort((a, b) => a - b);

/**
 * Under a class's row, once *More* was pressed: whose the class is and its code on that
 * association's list, the ring it runs in, how many ride it as a team, and whether
 * exhibitors must qualify for it. Each saves as it is chosen.
 */
export default function ClassMore({
  id,
  cls,
  choices,
  list,
  rings,
  saving,
  onWhose,
  onCode,
  onChange,
}: {
  id: string;
  cls: ShowClass;
  /** Whose it can be: each association the show runs under, or nobody's. Only an open
   *  one at a show under none, which is then not asked. */
  choices: Whose[];
  /** The class list of the association it is, where that one gives its classes codes. */
  list: ClassCatalog | undefined;
  /** The show's rings; one is nothing to choose between. */
  rings: ShowRing[];
  saving: boolean;
  onWhose: (to: Whose) => void;
  onCode: (code: string | null) => void;
  onChange: (patch: ClassPatch) => void;
}) {
  const its = classIs(cls);
  const now = cls.association_id ?? null;
  const onShow = choices.some((c) => c.id === now);
  const asksWhose = choices.length > 1 || !onShow;
  return (
    <div
      id={id}
      role="group"
      aria-label={`More about ${hashLabel(cls)}`}
      className="mb-2 space-y-2 rounded border px-3 py-2 text-xs"
      style={{ borderColor: 'var(--border)', backgroundColor: 'var(--bg-subtle)', color: 'var(--foreground)' }}
    >
      <div className="flex flex-wrap items-center gap-x-5 gap-y-2">
        {asksWhose && (
          <label className="flex items-center gap-1.5">
            Association
            <select
              value={now ?? ''}
              disabled={saving}
              onChange={(e) => {
                const to = choices.find((c) => (c.id ?? '') === e.target.value);
                if (to) onWhose(to);
              }}
              className={select}
              style={field}
            >
              {/* One left from an association the show dropped is seen, and not chosen. */}
              {!onShow && (
                <option value={now ?? ''} disabled>
                  {whoseOption(its.association_code)} (not on this show now)
                </option>
              )}
              {choices.map((c) => (
                <option key={c.id ?? ''} value={c.id ?? ''}>
                  {whoseOption(c.code)}
                </option>
              ))}
            </select>
          </label>
        )}
        {its.association_code && onShow && (list || its.code) && (
          <ClassCodeBox
            key={`${now}:${its.code}`}
            association={its.association_code}
            saved={its.code}
            list={list?.classes}
            saving={saving}
            onSave={onCode}
          />
        )}
        {rings.length > 1 && (
          <label
            className="flex items-center gap-1.5"
            title="The ring or arena this class is called in. The gate board and the gate steward's screen follow it."
          >
            Ring
            <select
              value={cls.ring_id ?? ''}
              disabled={saving}
              onChange={(e) => e.target.value && onChange({ ring_id: e.target.value })}
              className={select}
              style={field}
            >
              {!rings.some((r) => r.id === cls.ring_id) && <option value="">—</option>}
              {rings.map((r) => (
                <option key={r.id} value={r.id}>
                  {r.name}
                </option>
              ))}
            </select>
          </label>
        )}
        <label
          className="flex items-center gap-1.5"
          title="How many riders ride this class as a team — Tandem Bareback is 2, 4-In-A-Line 4. The rider who enters names the rest of the team, and the entry fee is charged once, to them."
        >
          Riders
          <select
            value={cls.team_size ?? ''}
            disabled={saving}
            onChange={(e) => onChange({ team_size: e.target.value ? Number(e.target.value) : null })}
            className={select}
            style={field}
          >
            <option value="">1</option>
            {teamSizes(cls.team_size).map((size) => (
              <option key={size} value={size}>
                {teamSizeLabel(size)}
              </option>
            ))}
          </select>
        </label>
        <label className="flex items-center gap-1.5">
          <input
            type="checkbox"
            checked={cls.entered_by_qualification}
            disabled={saving}
            onChange={(e) => onChange({ entered_by_qualification: e.target.checked })}
          />
          Must qualify
        </label>
        {saving && (
          <span role="status" style={muted}>
            Saving…
          </span>
        )}
      </div>
      <p style={muted}>
        Tick <strong>Must qualify</strong> for a class exhibitors are called back to, such as Grand &amp; Reserve: they
        can&rsquo;t enter it themselves, and the office still can.
        {rings.length === 1 &&
          ` Every class runs in ${rings[0].name}: add rings and arenas on Basics & Staff to pick one for each.`}
        {asksWhose &&
          ' A class goes in a division and an event of its own association, so changing whose it is moves it to that one’s of the same names. Any this show doesn’t have yet are added.'}
      </p>
    </div>
  );
}
