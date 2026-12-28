'use client';

import { useRef, useState } from 'react';
import { useRegisterStepAutosave } from '@/app/admin/shows/[id]/setup/_lib/StepAutosave';

/**
 * Names waiting to be created, sent one request at a time.
 *
 * Each request takes every name queued so far, since the bulk endpoints take a
 * list. A click while a request is out joins the queue and the running drain
 * picks it up; leaving the step waits for the queue to empty (capped, so a
 * request that never returns cannot trap somebody on the step).
 *
 * `post` says its own failure on screen: it must not throw.
 */
export function useAddQueue<T>(post: (items: T[]) => Promise<void>) {
  const queue = useRef<T[]>([]);
  const running = useRef(false);
  const postRef = useRef(post);
  postRef.current = post;
  const [pending, setPending] = useState<T[]>([]);

  async function drain() {
    if (running.current) return;
    running.current = true;
    try {
      while (queue.current.length > 0) {
        const items = queue.current.splice(0);
        try {
          await postRef.current(items);
        } finally {
          setPending((prev) => prev.filter((item) => !items.includes(item)));
        }
      }
    } finally {
      running.current = false;
    }
  }

  function enqueue(item: T) {
    queue.current.push(item);
    setPending((prev) => [...prev, item]);
    void drain();
  }

  const busy = () => queue.current.length > 0 || running.current;
  useRegisterStepAutosave(async () => {
    const deadline = Date.now() + 15_000;
    while (busy() && Date.now() < deadline) {
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
  }, busy);

  return { pending, enqueue };
}
