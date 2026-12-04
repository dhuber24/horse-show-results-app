// Globals are imported rather than declared ambiently: see `safe-next.test.ts`.
import { describe, expect, it } from '@jest/globals';

import { TAP_WORDS, canUseDesktopLayout, layoutFor, tapOrClick } from './layout-mode';

describe('canUseDesktopLayout', () => {
  it('is the three office roles', () => {
    expect(canUseDesktopLayout('ADMIN')).toBe(true);
    expect(canUseDesktopLayout('SHOW_MANAGER')).toBe(true);
    expect(canUseDesktopLayout('SHOW_SECRETARY')).toBe(true);
  });

  it('is nobody else, and nobody signed out', () => {
    for (const role of ['EXHIBITOR', 'TRAINER', 'SCRIBE', 'GATE_STEWARD', 'JUDGE', '', null, undefined]) {
      expect(canUseDesktopLayout(role)).toBe(false);
    }
  });
});

describe('layoutFor', () => {
  it('starts the office roles on desktop', () => {
    expect(layoutFor('SHOW_SECRETARY', undefined)).toBe('desktop');
    expect(layoutFor('ADMIN', 'nonsense')).toBe('desktop');
  });

  it('keeps an office browser on mobile once it chose mobile', () => {
    expect(layoutFor('SHOW_MANAGER', 'mobile')).toBe('mobile');
  });

  it('is always mobile for everybody else, cookie or not', () => {
    expect(layoutFor('EXHIBITOR', 'desktop')).toBe('mobile');
    expect(layoutFor('SCRIBE', undefined)).toBe('mobile');
    expect(layoutFor(undefined, undefined)).toBe('mobile');
  });
});

describe('tapOrClick', () => {
  it('taps on the mobile layout and clicks on the desktop one', () => {
    expect(tapOrClick('mobile', 'Tap')).toBe('Tap');
    expect(tapOrClick('desktop', 'Tap')).toBe('Click');
    expect(tapOrClick('desktop', 'tap')).toBe('click');
  });

  it('keeps the form it was given, capital and ending', () => {
    expect(Object.fromEntries(TAP_WORDS.map((word) => [word, tapOrClick('desktop', word)]))).toEqual({
      tap: 'click',
      Tap: 'Click',
      taps: 'clicks',
      tapped: 'clicked',
      Tapped: 'Clicked',
      tapping: 'clicking',
      Tapping: 'Clicking',
    });
    for (const word of TAP_WORDS) expect(tapOrClick('mobile', word)).toBe(word);
  });
});
