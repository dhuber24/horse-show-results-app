import { errorMessage } from '@/lib/api-error';
import { chosenAxisRows } from '@/lib/class-order';
import type { DivisionRow, EventRow, ListStore } from '@/components/show-rules/ListsEditor';
import type { ShowClass } from '@/lib/show-schedule';
import type { OnShow } from '@/lib/whose';

const PATH = { division: 'divisions', event: 'disciplines' } as const;

/** A show's divisions, events and classes, as saved. The first two have the "Unassigned"
 *  ones too, which a class can be in and nobody chose (`chosenAxisRows`). */
export type ShowLists = { divisions: DivisionRow[]; events: EventRow[]; classes: ShowClass[] };

/** All three, or null where any of them cannot be read. */
export async function readShowLists(showId: string): Promise<ShowLists | null> {
  const read = async (path: string) => {
    const res = await fetch(`/api/shows/${showId}/${path}`, { cache: 'no-store' });
    if (!res.ok) throw new Error();
    return res.json();
  };
  try {
    const [divisions, events, classes] = await Promise.all([read('divisions'), read('disciplines'), read('classes')]);
    return { divisions, events, classes };
  } catch {
    return null;
  }
}

/** A show's divisions and events, for `ListsEditor`: one request for each change. */
export function showListStore(showId: string, associations: OnShow[]): ListStore {
  const call = async (url: string, init: RequestInit, fallback: string): Promise<Response> => {
    let res: Response;
    try {
      res = await fetch(url, init);
    } catch {
      throw new Error('Network error — please try again.');
    }
    if (!res.ok && res.status !== 204) {
      throw new Error(errorMessage(await res.json().catch(() => null), fallback));
    }
    return res;
  };
  const idOf = (code: string | null | undefined) => associations.find((a) => a.code === code)?.id ?? null;
  return {
    load: async (axis) => {
      try {
        const res = await fetch(`/api/shows/${showId}/${PATH[axis]}`, {
          cache: 'no-store',
        });
        if (!res.ok) return null;
        return chosenAxisRows((await res.json()) as (DivisionRow | EventRow)[]);
      } catch {
        return null;
      }
    },
    add: async (axis, names, association, eventIds) => {
      const association_id = idOf(association);
      await call(
        `/api/shows/${showId}/${PATH[axis]}`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          // A new division goes under every event its association has; a class's own
          // create registers its pair anyway.
          body: JSON.stringify({ names, association_id, ...(axis === 'division' && { discipline_ids: eventIds }) }),
        },
        `Could not add ${names.join(', ')}.`,
      );
    },
    // A request for each association's among them: an exported list has several's.
    addRows: async (axis, rows, eventIdsOf) => {
      for (const association of new Set(rows.map((r) => r.association ?? null))) {
        const its = rows.filter((r) => (r.association ?? null) === association);
        await call(
          `/api/shows/${showId}/${PATH[axis]}`,
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              rows: its.map(({ name, age_min, age_max, age_as_of, default_score_type }) =>
                axis === 'division' ? { name, age_min, age_max, age_as_of } : { name, default_score_type },
              ),
              association_id: idOf(association),
              ...(axis === 'division' && { discipline_ids: eventIdsOf(association) }),
            }),
          },
          `Could not add ${its.map((r) => r.name).join(', ')}.`,
        );
      }
    },
    rename: async (axis, row, name) => {
      await call(
        `/api/shows/${showId}/${PATH[axis]}/${row.id}`,
        {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ name }),
        },
        `Could not rename “${row.name}”.`,
      );
    },
    remove: async (axis, row, withClasses) => {
      const query = withClasses ? '?with_classes=true' : '';
      await call(
        `/api/shows/${showId}/${PATH[axis]}/${row.id}${query}`,
        { method: 'DELETE' },
        `Could not remove “${row.name}”.`,
      );
    },
    saveAges: async (division, ages) => {
      await call(
        `/api/shows/${showId}/divisions/${division.id}`,
        {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(ages),
        },
        `Could not save the ages for ${division.name}.`,
      );
    },
  };
}
