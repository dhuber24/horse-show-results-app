'use client';

import { createContext, useCallback, useContext, type ReactNode } from 'react';
import { tapOrClick, type LayoutMode, type TapWord } from '@/lib/layout-mode';

/**
 * The layout the page is drawn in (`lib/layout-mode.ts`), for a component
 * whose words — not only its styling — depend on it. The `desktop:` variant
 * covers styling; it cannot change the text of a `title` or a sentence built in
 * code, and rendering both words with one hidden would put both in a test's
 * text and in an accessible name built from the DOM.
 *
 * The root layout provides it from the same `layoutFor()` answer it writes onto
 * `<html data-layout>`, so the server renders the right word and the first
 * paint never changes it. The layout only changes by a full reload
 * (`LayoutToggle`), so nothing here listens for a switch.
 *
 * Outside the provider — a component test — it is `mobile`, which is what
 * `layoutFor()` gives anybody who is not office staff.
 */
const LayoutModeContext = createContext<LayoutMode>('mobile');

export function LayoutModeProvider({ layout, children }: { layout: LayoutMode; children: ReactNode }) {
  return <LayoutModeContext.Provider value={layout}>{children}</LayoutModeContext.Provider>;
}

export function useLayoutMode(): LayoutMode {
  return useContext(LayoutModeContext);
}

/** `tapOrClick` for the layout on screen: `tapOrClick('Tap')` is "Tap" on the
 *  mobile layout and "Click" on the desktop one. For attributes and strings. */
export function useTapOrClick(): (word: TapWord) => string {
  const layout = useLayoutMode();
  return useCallback((word: TapWord) => tapOrClick(layout, word), [layout]);
}

/** The same word inline in JSX, and usable from a server component's markup:
 *  `<TapOrClick word="Tap" /> a column heading to sort.` */
export function TapOrClick({ word }: { word: TapWord }) {
  return <>{tapOrClick(useLayoutMode(), word)}</>;
}
