// Globals are imported rather than declared ambiently: see `safe-next.test.ts`.
import { describe, expect, it } from '@jest/globals';
import { render } from '@testing-library/react';

import { LayoutModeProvider, TapOrClick } from './LayoutMode';

describe('TapOrClick', () => {
  it('clicks on the desktop layout', () => {
    const { container } = render(
      <LayoutModeProvider layout="desktop">
        <p><TapOrClick word="Tap" /> a column heading to sort.</p>
      </LayoutModeProvider>,
    );
    expect(container.textContent).toBe('Click a column heading to sort.');
  });

  it('taps on the mobile layout', () => {
    const { container } = render(
      <LayoutModeProvider layout="mobile">
        <p><TapOrClick word="Tap" /> a column heading to sort.</p>
      </LayoutModeProvider>,
    );
    expect(container.textContent).toBe('Tap a column heading to sort.');
  });

  // Every page is inside the root layout's provider; outside one is a test,
  // and the answer is the one `layoutFor()` gives anybody but office staff.
  it('taps outside a provider', () => {
    const { container } = render(<p><TapOrClick word="tapped" /></p>);
    expect(container.textContent).toBe('tapped');
  });
});
