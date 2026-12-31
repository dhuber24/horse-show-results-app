'use client';

import { useId, useState } from 'react';
import type { DraggableProvided } from '@hello-pangea/dnd';
import { useLayoutMode } from '@/components/LayoutMode';
import type { ClassCatalog } from '@/lib/class-catalogs';
import { hashLabel } from '@/lib/class-number';
import { classIs, lacksCode } from '@/lib/class-whose';
import { MAX_CLASS_NAME } from '@/lib/company-classes';
import { OPEN_LABEL } from '@/lib/show-breed-association';
import { lostWith, type ShowClass, type ShowRing } from '@/lib/show-schedule';
import { teamSizeLabel } from '@/lib/teams';
import type { Whose } from '@/lib/whose';
import ClassMore from './ClassMore';
import ConfirmLine from './ConfirmLine';
import type { ClassChanges } from './useClassChanges';

const COLORS = {
  text: 'var(--foreground)',
  muted: 'var(--muted)',
  border: 'var(--border)',
  soft: 'var(--bg-subtle)',
  bg: 'var(--surface)',
  error: 'var(--error-strong)',
} as const;

const small = 'text-xs rounded border px-2 py-0.5 disabled:opacity-50';

/** The columns of the schedule, for its headings and its rows alike. Each row is a grid of
 *  its own, since one being dragged leaves the list, so every column but the names has a
 *  width. `whose` and `codes`: whether it has those two. */
export const classColumns = (whose: boolean, codes: boolean) =>
  [
    '2.5rem',
    '3.75rem',
    whose && '5.5rem',
    codes && '4.75rem',
    'minmax(0,2fr)',
    'minmax(0,1.2fr)',
    'minmax(0,1.2fr)',
    '12.5rem',
  ]
    .filter(Boolean)
    .join(' ');

/** A row, or the headings: stacked, and in columns once its own list is wide enough. */
export const ROW_LAYOUT =
  'flex flex-wrap items-start gap-x-3 gap-y-1 @4xl:grid @4xl:[grid-template-columns:var(--class-columns)]';

/**
 * A class on the schedule: the organization's own Classes table, with a number and a place
 * to drag it to (the owner, 2026-12-30). Its association, code, division and event are each
 * a column; *Rename*, *Remove* and *More* are at the end, and what is seldom changed is
 * under *More* (`ClassMore`).
 *
 * *Remove* takes a class off at once, as on the organization's page, unless something would
 * go with it: entries, a fee, a judging card. Then it says so first.
 */
export default function ClassRow({
  cls,
  division,
  event,
  columns,
  whose,
  codes,
  choices,
  givesCodes,
  list,
  rings,
  ticked,
  onTick,
  manualNumbers,
  numberShared,
  changes,
  busy,
  onWhose,
  onCode,
  onRemove,
  highlighted,
  provided,
  draggable,
  isDragging,
}: {
  cls: ShowClass;
  /** The names of what it is in. */
  division: string;
  event: string;
  /** `classColumns`, and whether it has the two that a show may do without. */
  columns: string;
  whose: boolean;
  codes: boolean;
  /** Whose a class can be here. */
  choices: Whose[];
  givesCodes: ReadonlySet<string>;
  /** The class list of the association it is, where that one gives codes. */
  list: ClassCatalog | undefined;
  rings: ShowRing[];
  ticked: boolean;
  onTick: () => void;
  /** The office numbers the classes, so its number is a box to type in. */
  manualNumbers: boolean;
  /** Another class of the show has its number. */
  numberShared: boolean;
  changes: ClassChanges;
  /** A change to many classes is on its way. */
  busy: boolean;
  onWhose: (to: Whose) => void;
  onCode: (code: string | null) => void;
  onRemove: () => void;
  /** Just added by hand, and pointed out. */
  highlighted: boolean;
  provided: DraggableProvided;
  /** Not while the list shows only some of the classes. */
  draggable: boolean;
  isDragging: boolean;
}) {
  const layout = useLayoutMode();
  const moreId = useId();
  const [more, setMore] = useState(false);
  const [removing, setRemoving] = useState(false);
  const { rename, problem } = changes;
  const saving = changes.saving.has(cls.id);
  const renaming = rename.open?.id === cls.id ? rename.open : null;
  const its = classIs(cls);
  const label = hashLabel(cls);
  const refused = problem?.id === cls.id ? problem.message : null;
  const lost = lostWith(cls);
  const entries = cls.entry_count ?? 0;
  const marks = [
    entries > 0 && `${entries} entered`,
    cls.team_size && teamSizeLabel(cls.team_size),
    cls.entered_by_qualification && 'Must qualify',
    rings.length > 1 && rings.find((r) => r.id === cls.ring_id)?.name,
  ].filter(Boolean);
  const gone = !choices.some((c) => c.id === (cls.association_id ?? null));
  const warn = {
    color: 'var(--text-deep)',
    borderColor: 'var(--warning-border)',
    backgroundColor: 'var(--warning-bg)',
  };

  return (
    <li
      id={`class-row-${cls.id}`}
      ref={provided.innerRef}
      {...provided.draggableProps}
      // The whole row is the handle: a drag starts with a long press on it, and the ⠿
      // alone is 10px wide on the phone the office works from. The library starts none
      // from a control, so those still do what they say.
      {...provided.dragHandleProps}
      title={
        draggable
          ? layout === 'desktop'
            ? 'Click and drag into a new running order'
            : 'Tap and hold to drag into a new running order'
          : undefined
      }
      className="@container border-t text-sm hover:bg-[var(--bg-subtle)] focus-within:bg-[var(--bg-subtle)]"
      style={{
        borderColor: COLORS.soft,
        backgroundColor: removing ? 'var(--error-bg)' : isDragging || highlighted ? 'var(--warning-bg)' : undefined,
        ...(draggable && { userSelect: 'none', cursor: 'grab' }),
        ...provided.draggableProps.style,
      }}
    >
      <div
        className={`${ROW_LAYOUT} px-1 py-1.5`}
        style={{ '--class-columns': columns, color: COLORS.text } as React.CSSProperties}
      >
        <span className="flex items-center gap-2 pt-0.5">
          <input type="checkbox" checked={ticked} onChange={onTick} aria-label={`Select ${label}`} />
          {draggable && (
            <span aria-hidden="true" className="select-none" style={{ color: 'var(--muted)' }}>
              ⠿
            </span>
          )}
        </span>
        {manualNumbers ? (
          // Uncontrolled and keyed on the saved number, so a new one replaces the box
          // rather than fighting a half-typed one.
          <input
            key={cls.class_number}
            type="text"
            defaultValue={cls.class_number}
            maxLength={20}
            placeholder="—"
            onBlur={(e) => {
              if (!changes.setNumber(cls, e.target.value)) e.target.value = cls.class_number;
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter') e.currentTarget.blur();
              if (e.key === 'Escape') {
                e.currentTarget.value = cls.class_number;
                e.currentTarget.blur();
              }
            }}
            aria-label={`Class number — ${cls.class_name}`}
            aria-invalid={numberShared || undefined}
            title={
              numberShared
                ? `Another class on this show has #${cls.class_number.trim()} too. Give each its own number.`
                : 'This class’s number. Leave it blank for a class with none, like a Grand & Reserve class.'
            }
            className="w-14 rounded border px-1 py-0.5 font-mono text-sm"
            style={{
              borderColor: numberShared ? COLORS.error : COLORS.border,
              backgroundColor: COLORS.bg,
              color: 'var(--accent)',
            }}
          />
        ) : (
          <span
            className="font-mono"
            style={{ color: cls.class_number ? 'var(--accent)' : COLORS.muted }}
            title={
              cls.class_number ? undefined : 'No number: exhibitors are called back to this class, not entered in it'
            }
          >
            {cls.class_number || '—'}
          </span>
        )}
        {whose && (
          <span className="whitespace-nowrap" style={{ color: COLORS.muted }}>
            {its.association_code ?? OPEN_LABEL}
            {gone && (
              <span className="text-xs whitespace-normal @4xl:block" style={{ color: 'var(--warning)' }}>
                {' '}
                Not on this show now
              </span>
            )}
          </span>
        )}
        {codes && (
          <span className="whitespace-nowrap" style={{ color: COLORS.muted }}>
            {lacksCode(its, givesCodes) ? (
              <button
                type="button"
                onClick={() => setMore(true)}
                aria-label={`No code. Give ${label} its ${its.association_code} code`}
                className="rounded border px-1 text-xs"
                style={warn}
              >
                No code
              </button>
            ) : (
              (its.code ?? <span className="hidden @4xl:inline">—</span>)
            )}
          </span>
        )}
        <div className="min-w-0 basis-full break-words">
          {renaming ? (
            <form
              className="flex flex-wrap items-center gap-2"
              onSubmit={(e) => {
                e.preventDefault();
                rename.save();
              }}
            >
              <input
                type="text"
                value={renaming.draft}
                maxLength={MAX_CLASS_NAME}
                autoFocus
                onChange={(e) => rename.type(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Escape') rename.cancel();
                }}
                aria-label={`New name for ${label}`}
                className="w-56 max-w-full rounded border px-2 py-1 text-sm"
                style={{ borderColor: COLORS.border, backgroundColor: COLORS.bg, color: COLORS.text }}
              />
              <button
                type="submit"
                disabled={saving || !renaming.draft.trim()}
                className="rounded px-2.5 py-1 text-xs font-medium disabled:opacity-50"
                style={{ backgroundColor: COLORS.text, color: COLORS.soft }}
              >
                {saving ? 'Saving…' : 'Save'}
              </button>
              <button
                type="button"
                onClick={rename.cancel}
                disabled={saving}
                className="text-xs hover:underline disabled:opacity-50"
                style={{ color: COLORS.muted }}
              >
                Cancel
              </button>
            </form>
          ) : (
            cls.class_name
          )}
          {marks.length > 0 && (
            <span className="block text-xs" style={{ color: COLORS.muted }}>
              {marks.join(' · ')}
            </span>
          )}
          <span className="block text-xs @4xl:hidden" style={{ color: COLORS.muted }}>
            {division} · {event}
          </span>
        </div>
        <span className="hidden min-w-0 break-words @4xl:block">{division}</span>
        <span className="hidden min-w-0 break-words @4xl:block">{event}</span>
        <span className="flex gap-1.5 @4xl:justify-end">
          {!renaming && (
            <>
              <button
                type="button"
                onClick={() => void rename.start(cls)}
                disabled={saving || busy}
                aria-label={`Rename ${label}`}
                className={small}
                style={{ borderColor: COLORS.border, color: COLORS.text, backgroundColor: COLORS.bg }}
              >
                Rename
              </button>
              <button
                type="button"
                onClick={() => (lost ? setRemoving(!removing) : onRemove())}
                disabled={saving || busy}
                aria-label={`Remove ${label}`}
                className={small}
                style={{ borderColor: COLORS.border, color: 'var(--error)', backgroundColor: COLORS.bg }}
              >
                Remove
              </button>
              <button
                type="button"
                onClick={() => setMore(!more)}
                aria-expanded={more}
                aria-controls={more ? moreId : undefined}
                aria-label={`More about ${label}`}
                className={small}
                style={{ borderColor: COLORS.border, color: COLORS.text, backgroundColor: COLORS.bg }}
              >
                {more ? 'Less' : 'More'}
              </button>
            </>
          )}
        </span>
      </div>
      {removing && (
        <div className="px-1 pb-2">
          <ConfirmLine
            label={`Confirm removing ${label}`}
            question={`Remove ${label}? ${lost}`}
            yes="Yes, remove it"
            danger
            busy={busy}
            onYes={() => {
              setRemoving(false);
              onRemove();
            }}
            onCancel={() => setRemoving(false)}
          />
        </div>
      )}
      {refused && (
        <p role="alert" className="px-1 pb-2 text-xs" style={{ color: COLORS.error }}>
          {refused}
        </p>
      )}
      {more && (
        <ClassMore
          id={moreId}
          cls={cls}
          choices={choices}
          list={list}
          rings={rings}
          saving={saving || busy}
          onWhose={onWhose}
          onCode={onCode}
          onChange={(patch) => void changes.change(cls, patch)}
        />
      )}
    </li>
  );
}
