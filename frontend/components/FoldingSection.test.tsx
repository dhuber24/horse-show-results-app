// Globals are imported rather than declared ambiently: see `safe-next.test.ts`.
import { describe, expect, it } from '@jest/globals';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';

import FoldingSection from './FoldingSection';
import { LayoutModeProvider } from './LayoutMode';

describe('FoldingSection', () => {
  it('says click on the desktop layout, where the mobile one says tap', async () => {
    const user = userEvent.setup();
    render(
      <LayoutModeProvider layout="desktop">
        <FoldingSection title="Show Staff" hint="Who works the show." summary="Run by Acme">
          <input aria-label="Email" />
        </FoldingSection>
      </LayoutModeProvider>,
    );
    expect(screen.getByText('click to expand')).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Show Staff' }));
    expect(screen.getByText('click to collapse')).toBeTruthy();
  });

  it('starts folded when it has no Save button, showing its line and not its controls', () => {
    render(
      <FoldingSection title="Rings & arenas" hint="Where classes run." summary="2 rings: Main, Warm-up">
        <input aria-label="New ring" />
      </FoldingSection>,
    );
    const title = screen.getByRole('button', { name: 'Rings & arenas' });
    expect(title.getAttribute('aria-expanded')).toBe('false');
    expect(screen.getByText('2 rings: Main, Warm-up')).toBeTruthy();
    expect(screen.getByText('tap to expand')).toBeTruthy();
    expect(screen.queryByLabelText('New ring')).toBeNull();
    expect(screen.queryByText('Where classes run.')).toBeNull();
  });

  it('opens from its title to its hint and controls, and folds again', async () => {
    const user = userEvent.setup();
    render(
      <FoldingSection title="Show Staff" hint="Who works the show." summary="Run by Acme">
        <input aria-label="Email" />
      </FoldingSection>,
    );
    await user.click(screen.getByRole('button', { name: 'Show Staff' }));
    expect(screen.getByLabelText('Email')).toBeTruthy();
    expect(screen.getByText('Who works the show.')).toBeTruthy();
    expect(screen.queryByText('Run by Acme')).toBeNull();
    expect(screen.getByText('tap to collapse')).toBeTruthy();

    await user.click(screen.getByRole('button', { name: 'Show Staff' }));
    expect(screen.queryByLabelText('Email')).toBeNull();
  });

  it('folds when the page that owns it says so, as a section with a Save button does once saved', async () => {
    function Saved() {
      const [open, setOpen] = useState(true);
      return (
        <FoldingSection title="Show details" summary="Paint-O-Rama" open={open} onToggle={() => setOpen(!open)}>
          <button type="button" onClick={() => setOpen(false)}>
            Save show details
          </button>
        </FoldingSection>
      );
    }
    const user = userEvent.setup();
    render(<Saved />);
    expect(screen.getByRole('button', { name: 'Show details' }).getAttribute('aria-expanded')).toBe('true');
    await user.click(screen.getByRole('button', { name: 'Save show details' }));
    expect(screen.getByRole('button', { name: 'Show details' }).getAttribute('aria-expanded')).toBe('false');
    expect(screen.getByText('Paint-O-Rama')).toBeTruthy();
  });
});
