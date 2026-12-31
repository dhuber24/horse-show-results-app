'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import ClassesPicker from '@/components/show-rules/ClassesPicker';
import { errorMessage } from '@/lib/api-error';
import {
  addedInWords,
  stillOffered,
  type CompanyClass,
  type OfferedClass,
  type OfferedClasses,
} from '@/lib/company-classes';

type Named = { id: string; name: string };

/**
 * An association's classes, to add to an organization's list (the owner's request,
 * 2026-12-27): *Add APHA classes*, as *Add APHA divisions* does beside it, one for each
 * association whose shows the organization puts on. A class goes with its code where the
 * list has them (`ClassesPicker`).
 *
 * The association's list is read when the panel is first opened, and again when a class
 * has brought a division or event: where the rest go depends on those.
 */
export default function AssociationClasses({
  companyId,
  association,
  givesCodes,
  startOpen,
  divisions,
  events,
  classes,
  note,
  onAdd,
}: {
  companyId: string;
  /** Its code, "APHA". */
  association: string;
  /** Whether its classes have codes: APHA's do, and NSBA's do not. */
  givesCodes: boolean;
  startOpen: boolean;
  /** The organization's own lists as they stand. */
  divisions: Named[];
  events: Named[];
  /** Its class list as it stands. */
  classes: CompanyClass[];
  /** What adding the last ones did besides: the division and event they brought. */
  note: string | null;
  /** Adds the classes; throws an Error saying why not. */
  onAdd: (rows: OfferedClass[]) => Promise<void>;
}) {
  const [opened, setOpened] = useState(startOpen);
  const [list, setList] = useState<OfferedClasses | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const mounted = useRef(true);
  const loads = useRef(0);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  const load = useCallback(async () => {
    setLoadError(null);
    const failed = `${association}’s classes could not be loaded.`;
    const turn = ++loads.current;
    let problem = failed;
    try {
      const res = await fetch(
        `/api/my-company/${companyId}/show-rules/association-classes/${encodeURIComponent(association)}`,
        { cache: 'no-store' },
      );
      const json = await res.json().catch(() => null);
      if (!mounted.current || turn !== loads.current) return;
      if (res.ok && json) {
        setList(json as OfferedClasses);
        return;
      }
      problem = errorMessage(json, failed);
    } catch {
      if (!mounted.current || turn !== loads.current) return;
    }
    setLoadError(problem);
  }, [association, companyId]);

  const lists = [...divisions, ...events].map((r) => r.name).join('\n');
  const readFor = useRef<string | null>(null);
  useEffect(() => {
    if (!opened || readFor.current === lists) return;
    readFor.current = lists;
    void load();
  }, [opened, lists, load]);

  const left = new Set(stillOffered(list?.classes ?? [], classes, association).map((c) => c.id));
  return (
    <ClassesPicker
      owner="organization"
      association={association}
      title={`Add ${association} classes`}
      intro={`From ${association}’s ${list?.source_year ? `${list.source_year} ` : ''}class list. Press + to add a class to your list below${givesCodes ? `, with its ${association} code` : ''}. If its division or event is not on your lists yet, that is added too. Remove a class there and it comes back here.`}
      rows={list?.classes ?? null}
      isLeft={(row) => left.has(row.id)}
      noneLeft={`Every ${association} class is on your list.`}
      startsOnYours={{ division: divisions.length > 0, event: events.length > 0 }}
      startOpen={startOpen}
      onOpen={() => setOpened(true)}
      loadError={loadError}
      onRetry={() => void load()}
      onAdd={async (rows) => {
        await onAdd(rows);
        return `Added ${addedInWords(rows)} to your list.`;
      }}
      note={note}
    />
  );
}
