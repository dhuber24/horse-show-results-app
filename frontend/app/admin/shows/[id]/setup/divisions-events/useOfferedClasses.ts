import { useEffect, useState } from 'react';
import type { ClassCatalog } from '@/lib/class-catalogs';
import type { StandardClasses } from '@/lib/show-classes-offered';

export type OfferedToShow = { standard: StandardClasses; lists: ClassCatalog[] };

/**
 * What a show can be given: its organization's standard classes, and the class lists of
 * the associations it runs under. Null until they are read.
 *
 * Read again whenever the show's divisions and events change (`listsKey`), since each
 * class says which of those it goes in and which it would bring. The ones on screen stay
 * until then.
 */
export function useOfferedClasses(showId: string, listsKey: string) {
  const [offered, setOffered] = useState<OfferedToShow | null>(null);
  const [failed, setFailed] = useState(false);
  const [tries, setTries] = useState(0);
  useEffect(() => {
    let live = true;
    const read = async (path: string) => {
      const res = await fetch(`/api/shows/${showId}/classes/${path}`, { cache: 'no-store' });
      if (!res.ok) throw new Error();
      return res.json();
    };
    setFailed(false);
    Promise.all([read('standard'), read('catalog')])
      .then(([standard, lists]) => {
        if (live) setOffered({ standard, lists });
      })
      .catch(() => {
        if (live) setFailed(true);
      });
    return () => {
      live = false;
    };
  }, [showId, listsKey, tries]);
  return { offered, failed, tryAgain: () => setTries((n) => n + 1) };
}
