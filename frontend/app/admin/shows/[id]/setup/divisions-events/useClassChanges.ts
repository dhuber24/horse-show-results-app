import { useRef, useState } from 'react';
import { useRegisterStepAutosave } from '@/app/admin/shows/[id]/setup/_lib/StepAutosave';
import { nameKey } from '@/lib/class-catalogs';
import { messageOf, saveJson } from '@/lib/save-json';
import { numberProblem, type ShowClass } from '@/lib/show-schedule';

/** What of one class its row changes. */
export type ClassPatch = Partial<
  Pick<ShowClass, 'class_name' | 'class_number' | 'ring_id' | 'team_size' | 'entered_by_qualification'>
>;

export type SetClasses = (change: (classes: ShowClass[]) => ShowClass[]) => void;

const tidy = (name: string) => name.trim().replace(/\s+/g, ' ');

/**
 * Changing one class from its row. Each change shows at once and saves; one that is
 * refused is put back, with the reason on that row (`problem`), since the top of the page
 * is a screen away from a class halfway down.
 *
 * A name is typed and saved on its own, one at a time, and an open one is saved on leaving
 * the tab, as on the Divisions and Events tabs. This is held over the section that folds,
 * so folding it drops nothing.
 */
export function useClassChanges({
  showId,
  classes,
  setClasses,
  manualNumbers,
  reload,
}: {
  showId: string;
  classes: ShowClass[];
  setClasses: SetClasses;
  manualNumbers: boolean;
  reload: () => Promise<unknown>;
}) {
  const [saving, setSaving] = useState<ReadonlySet<string>>(new Set());
  const [problem, setProblem] = useState<{ id: string; message: string } | null>(null);
  const [renaming, setRenaming] = useState<{ id: string; draft: string } | null>(null);
  const inFlight = useRef(new Set<Promise<unknown>>());

  async function send(cls: ShowClass, patch: ClassPatch): Promise<boolean> {
    const its = (Object.keys(patch) as (keyof ClassPatch)[]).map((key) => [key, cls[key]]);
    const put = (to: ClassPatch) => setClasses((all) => all.map((c) => (c.id === cls.id ? { ...c, ...to } : c)));
    const failed = `Could not change ${cls.class_name}.`;
    setProblem(null);
    setSaving((prev) => new Set(prev).add(cls.id));
    put(patch);
    try {
      await saveJson(`/api/shows/${showId}/classes/${cls.id}`, 'PATCH', patch, failed);
      // One entered by qualifying has no number, so GaitDesk's numbers after it move.
      if ('entered_by_qualification' in patch && !manualNumbers) await reload();
      return true;
    } catch (e) {
      put(Object.fromEntries(its));
      setProblem({ id: cls.id, message: messageOf(e, failed) });
      await reload();
      return false;
    } finally {
      setSaving((prev) => new Set([...prev].filter((id) => id !== cls.id)));
    }
  }

  function change(cls: ShowClass, patch: ClassPatch): Promise<boolean> {
    const saved = send(cls, patch);
    inFlight.current.add(saved);
    void saved.finally(() => inFlight.current.delete(saved));
    return saved;
  }

  /** Saves a typed number. False for one that is refused before it is sent: the box goes
   *  back to the class's own. */
  function setNumber(cls: ShowClass, typed: string): boolean {
    const number = typed.trim();
    if (number === cls.class_number) {
      setProblem((prev) => (prev?.id === cls.id ? null : prev));
      return true;
    }
    const message = numberProblem(classes, cls, number);
    if (message) {
      setProblem({ id: cls.id, message });
      return false;
    }
    void change(cls, { class_number: number });
    return true;
  }

  const renamed = () => classes.find((c) => c.id === renaming?.id);
  const renameDirty = () => {
    const cls = renamed();
    return Boolean(cls && renaming && tidy(renaming.draft) !== cls.class_name);
  };

  /** Saves the open rename. False when something stopped it: it stays open, and says why. */
  async function saveRename(): Promise<boolean> {
    const cls = renamed();
    if (!cls || !renaming || !renameDirty()) {
      setRenaming(null);
      return true;
    }
    const name = tidy(renaming.draft);
    const twin = classes.some(
      (c) => c.id !== cls.id && c.class_date === cls.class_date && nameKey(c.class_name) === nameKey(name),
    );
    if (!name || twin) {
      setProblem({ id: cls.id, message: name ? `“${name}” already runs that day.` : 'A class needs a name.' });
      return false;
    }
    if (!(await change(cls, { class_name: name }))) return false;
    setRenaming(null);
    return true;
  }

  useRegisterStepAutosave(
    async () => {
      await Promise.all(inFlight.current);
      if (!(await saveRename())) throw new Error('The new name was not saved.');
    },
    () => inFlight.current.size > 0 || renameDirty(),
  );

  return {
    /** The classes with a change on its way. */
    saving,
    problem,
    setProblem,
    change,
    setNumber,
    rename: {
      open: renaming,
      /** Opens a class's name, once one open already is saved. */
      start: async (cls: ShowClass) => {
        if (!(await saveRename())) return;
        setProblem(null);
        setRenaming({ id: cls.id, draft: cls.class_name });
      },
      type: (draft: string) => setRenaming((prev) => prev && { ...prev, draft }),
      save: () => void saveRename(),
      cancel: () => {
        setRenaming(null);
        setProblem(null);
      },
    },
  };
}

export type ClassChanges = ReturnType<typeof useClassChanges>;
