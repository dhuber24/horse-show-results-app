'use client';

import { Fragment, useEffect, useState } from 'react';
import type { AssociationOption } from '@/components/AssociationSelect';
import { ClassCodeBox, WhoseButton, listedAs, type ListedClass } from '@/components/ClassCodes';
import FoldingSection from '@/components/FoldingSection';
import { isOf, linesNow, withAssociation, type BillClassIs, type BillLine, type ChosenLines } from '@/lib/bill-classes';
import { lacksCode, whoseGroups, whoseSummary, whoseText } from '@/lib/class-whose';
import { inWords } from '@/lib/company-associations';
import type { ExtractedClass, ShowBillImport } from '@/lib/showbill-import';

const muted = { color: 'var(--muted)' } as const;
const text = { color: 'var(--foreground)' } as const;

/** Whose each class would be at a show under these: null while that is being worked out,
 *  and 'failed' where it could not be. */
function useBillLines(importId: string, breedIds: string[], clubIds: string[]): BillLine[] | 'failed' | null {
  const asked = JSON.stringify({ breed_association_ids: breedIds, club_ids: clubIds });
  const [answer, setAnswer] = useState<{ asked: string; lines: BillLine[] | 'failed' } | null>(null);
  useEffect(() => {
    let live = true;
    const settle = (lines: BillLine[] | 'failed') => live && setAnswer({ asked, lines });
    fetch(`/api/show-bill-imports/${importId}/classes`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: asked,
    })
      .then((res) => (res.ok ? res.json() : null))
      .then((json) => settle(Array.isArray(json) ? json : 'failed'))
      .catch(() => settle('failed'));
    return () => {
      live = false;
    };
  }, [importId, asked]);
  return answer?.asked === asked ? answer.lines : null;
}

/**
 * *Classes*, on a show bill's confirm page: whose each class on the bill is, with its code
 * there, or that it is an open class, which has none (the owner, 2026-12-30). Folded, it
 * counts them; open, it lists every class with what on the bill says so, to change here or
 * later on the show's Classes tab. A class the bill runs for two associations is one for each.
 *
 * It is worked out again as a breed association or a club is checked (`showbill_classes.py`
 * on the backend). A show under none has only open classes, so there is nothing to say.
 */
export default function BillClasses({
  imp,
  breeds,
  clubs,
  chosen,
  onChange,
}: {
  imp: ShowBillImport;
  /** The breed associations and clubs checked. */
  breeds: AssociationOption[];
  clubs: AssociationOption[];
  chosen: ChosenLines;
  onChange: (chosen: ChosenLines) => void;
}) {
  const lines = useBillLines(
    imp.id,
    breeds.map((a) => a.id),
    clubs.map((a) => a.id),
  );
  const onShow = [...breeds, ...clubs];
  if (onShow.length === 0) return null;
  if (!Array.isArray(lines)) {
    const why = lines
      ? 'Whose each class is could not be worked out to show here. Create the show, and change any of them on its Classes tab.'
      : 'Working out whose each class is…';
    return (
      <FoldingSection title="Classes" summary={<span role="status">{why}</span>}>
        <p role="status" className="text-sm" style={muted}>
          {why}
        </p>
      </FoldingSection>
    );
  }

  // The breed associations whose lists give their classes a code.
  const givesCodes = new Set(breeds.filter((a) => imp.resolved?.class_codes?.[a.id]).map((a) => a.code));
  const now = linesNow(lines, chosen, onShow);
  const made = now.flatMap((line) => line.classes.map((its) => isOf(its, onShow)));
  const order = onShow.map((a) => a.code);
  return (
    <FoldingSection
      title="Classes"
      hint={`Each class is ${inWords(order).replace(/ and /, ' or ')}’s, with its code there, or an open class, which has none. This is what the bill says of each. Press one to change it, here or later on the show’s Classes tab. The names stay the bill’s.`}
      summary={`${made.length === lines.length ? '' : `${made.length} classes from the ${lines.length} on the bill: `}${whoseSummary(made, order, givesCodes)}`}
    >
      <ClassList
        imp={imp}
        lines={now}
        breeds={breeds}
        onShow={onShow}
        givesCodes={givesCodes}
        isChosen={(i) => now[i] !== lines[i]}
        onLine={(i, classes) => {
          const rest = { ...chosen };
          if (classes) rest[i] = classes;
          else delete rest[i];
          onChange(rest);
        }}
      />
    </FoldingSection>
  );
}

function ClassList({
  imp,
  lines,
  breeds,
  onShow,
  givesCodes,
  isChosen,
  onLine,
}: {
  imp: ShowBillImport;
  lines: BillLine[];
  breeds: AssociationOption[];
  onShow: AssociationOption[];
  givesCodes: ReadonlySet<string>;
  isChosen: (i: number) => boolean;
  /** What the office says of one, or null to go back to what the bill says. */
  onLine: (i: number, classes: BillClassIs[] | null) => void;
}) {
  const [groupKey, setGroupKey] = useState('');
  const [open, setOpen] = useState<number | null>(null);
  const lists = useClassLists(breeds.filter((a) => givesCodes.has(a.code)).map((a) => a.id));
  const groups = whoseGroups(
    lines.flatMap((line) => line.classes.map((its) => isOf(its, onShow))),
    onShow.map((a) => a.code),
    givesCodes,
  );
  const group = groups.find((g) => g.key === groupKey);
  const classes = imp.extracted?.classes ?? [];

  /** The class of an association's list that this one is, by its code. */
  const listed = ({ association_id: id, code }: BillClassIs, i: number) => {
    if (!id || !code) return null;
    const matched = imp.resolved?.class_codes?.[id]?.[i];
    return matched?.code === code ? matched : (lists[id]?.find((row) => row.code === code) ?? null);
  };

  return (
    <div className="space-y-2">
      {groups.length > 1 && (
        <label className="flex items-center gap-1.5 text-xs" style={muted}>
          Show
          <select
            value={group?.key ?? ''}
            onChange={(e) => {
              setGroupKey(e.target.value);
              setOpen(null);
            }}
            className="text-sm border rounded px-2 py-1"
            style={{ ...text, borderColor: 'var(--border)', backgroundColor: 'var(--surface)' }}
          >
            <option value="">Every class</option>
            {groups.map((g) => (
              <option key={g.key} value={g.key}>
                {g.label} ({g.count})
              </option>
            ))}
          </select>
        </label>
      )}
      <div className="max-h-96 overflow-auto">
        <table className="w-full text-sm">
          <thead className="sticky top-0" style={{ backgroundColor: 'var(--surface)' }}>
            <tr className="text-left text-xs" style={muted}>
              <th className="py-1 pr-2">#</th>
              <th className="py-1 pr-2">Class on the bill</th>
              <th className="py-1 pr-2">Whose class</th>
              <th className="py-1">Why</th>
            </tr>
          </thead>
          <tbody>
            {lines.map((line, i) => {
              const cls = classes[i];
              const its = line.classes.map((c) => isOf(c, onShow));
              if (!cls || (group && !its.some(group.has))) return null;
              const on = line.classes.flatMap((c) => listed(c, i) ?? []).map(listedAs);
              return (
                <Fragment key={i}>
                  <tr className="border-t align-top" style={{ borderColor: 'var(--bg-subtle)' }}>
                    <td className="py-1 pr-2 font-mono text-xs" style={muted}>
                      {cls.number ?? ''}
                    </td>
                    <td className="py-1 pr-2" style={text}>
                      {cls.name}
                      {cls.bracket ? (
                        <span className="text-xs" style={muted}>
                          {' '}
                          · {cls.bracket}
                        </span>
                      ) : null}
                    </td>
                    <td className="py-1 pr-2">
                      <WhoseButton
                        texts={its.map((c) => whoseText(c, givesCodes))}
                        short={its.some((c) => lacksCode(c, givesCodes))}
                        open={open === i}
                        of={nameOf(cls)}
                        onClick={() => setOpen(open === i ? null : i)}
                      />
                    </td>
                    <td className="py-1 text-xs" style={muted}>
                      {[...on, line.why].join(' · ')}
                    </td>
                  </tr>
                  {open === i && (
                    <tr>
                      <td />
                      <td colSpan={3} className="pb-2">
                        <WhoseIsIt
                          of={nameOf(cls)}
                          classes={line.classes}
                          onShow={onShow}
                          givesCodes={givesCodes}
                          lists={lists}
                          matched={(id) => imp.resolved?.class_codes?.[id]?.[i]?.code ?? null}
                          onChange={(now) => onLine(i, now)}
                          onUndo={isChosen(i) ? () => onLine(i, null) : undefined}
                          onClose={() => setOpen(null)}
                        />
                      </td>
                    </tr>
                  )}
                </Fragment>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}

const nameOf = (cls: ExtractedClass) => (cls.number ? `${cls.number}. ${cls.name}` : cls.name);

/** Under a class once it is pressed: the associations it is a class of, each with its code. */
function WhoseIsIt({
  of,
  classes,
  onShow,
  givesCodes,
  lists,
  matched,
  onChange,
  onUndo,
  onClose,
}: {
  of: string;
  classes: BillClassIs[];
  onShow: AssociationOption[];
  givesCodes: ReadonlySet<string>;
  lists: Record<string, ListedClass[]>;
  /** The code an association's list has for it, or null. */
  matched: (associationId: string) => string | null;
  onChange: (classes: BillClassIs[]) => void;
  /** Left out while it is what the bill says. */
  onUndo?: () => void;
  onClose: () => void;
}) {
  const checked = onShow.filter((a) => classes.some((its) => its.association_id === a.id));
  return (
    <div role="group" aria-label={`Whose class ${of} is`} className="space-y-1.5 text-xs" style={text}>
      {onShow.map((a) => {
        const its = classes.find((c) => c.association_id === a.id);
        return (
          <div key={a.id} className="flex flex-wrap items-center gap-x-4 gap-y-1">
            <label className="flex items-center gap-1.5">
              <input
                type="checkbox"
                checked={its !== undefined}
                onChange={(e) => onChange(withAssociation(classes, a, e.target.checked, onShow, matched(a.id)))}
              />
              {a.code}
            </label>
            {its && givesCodes.has(a.code) && (
              <ClassCodeBox
                key={its.code}
                association={a.code}
                saved={its.code}
                list={lists[a.id]}
                onSave={(code) => onChange(classes.map((c) => (c === its ? { ...c, code } : c)))}
              />
            )}
          </div>
        );
      })}
      <p style={muted}>
        {checked.length === 0
          ? 'With none checked it is an open class.'
          : checked.length === 1
            ? `It is ${checked[0].code}’s class. Check another as well where the bill runs it for both: that makes a class for each.`
            : `A class for each of ${inWords(checked.map((a) => a.code))}. Only ${checked[0].code}’s keeps the number on the bill, because no two classes share one.`}
      </p>
      <p className="flex gap-3">
        {onUndo && (
          <button type="button" onClick={onUndo} className="underline" style={muted}>
            Back to what the bill says
          </button>
        )}
        <button type="button" onClick={onClose} className="underline" style={muted}>
          Close
        </button>
      </p>
    </div>
  );
}

/** Associations' class lists, by id: each once it has been read. */
function useClassLists(associationIds: string[]): Record<string, ListedClass[]> {
  const wanted = associationIds.join();
  const [lists, setLists] = useState<Record<string, ListedClass[]>>({});
  useEffect(() => {
    let live = true;
    for (const id of wanted.split(',').filter(Boolean)) {
      fetch(`/api/class-catalogs/${id}`, { cache: 'no-store' })
        .then((res) => (res.ok ? res.json() : null))
        .then((json) => {
          if (live && Array.isArray(json?.classes)) setLists((now) => ({ ...now, [id]: json.classes }));
        })
        .catch(() => undefined);
    }
    return () => {
      live = false;
    };
  }, [wanted]);
  return lists;
}
