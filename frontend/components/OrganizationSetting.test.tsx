// Globals are imported rather than declared ambiently: see `safe-next.test.ts`.
import { describe, expect, it } from '@jest/globals';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';

import FoldingSection from './FoldingSection';
import OrganizationSetting, { OrganizationNote } from './OrganizationSetting';

/** What a setup step draws around a field that is not what its organization has set (the
 *  owner, 2026-12-30: "highlight each field that was overridden/different from their
 *  defaults"). */

const DIFFERENCE = { setting: '7 places', fromBill: false };

describe('OrganizationSetting', () => {
  function Places() {
    const [places, setPlaces] = useState('7');
    return (
      <OrganizationSetting difference={places === '7' ? undefined : DIFFERENCE}>
        <input aria-label="Places" value={places} onChange={(e) => setPlaces(e.target.value)} />
      </OrganizationSetting>
    );
  }

  it('is highlighted as it is typed, and keeps the cursor in the box', async () => {
    render(<Places />);
    const line = () => screen.queryByText('Different from your organization’s default settings: 7 places.');
    const box = screen.getByLabelText('Places');
    expect(line()).toBeNull();
    await userEvent.type(box, '5');
    expect(line()).not.toBeNull();
    expect(document.activeElement).toBe(box);
    await userEvent.type(box, '{Backspace}');
    expect(line()).toBeNull();
    expect(document.activeElement).toBe(box);
  });
});

describe('OrganizationNote', () => {
  it('says how many are different, that none is, and nothing for a show of no organization’s', () => {
    const { container, rerender } = render(<OrganizationNote organization="Alpha Club" count={2} />);
    expect(container.textContent).toMatch(/^2 settings here are different from Alpha Club’s/);
    rerender(<OrganizationNote organization="Alpha Club" count={0} />);
    expect(container.textContent).toBe('Everything here is the same as Alpha Club’s settings.');
    rerender(<OrganizationNote count={0} />);
    expect(container.textContent).toBe('');
  });
});

describe('a folded section', () => {
  it('says how many of the settings inside it are different, or what its one setting is', () => {
    render(
      <>
        <FoldingSection title="Health papers" different={2} summary="Coggins">
          <p>inside</p>
        </FoldingSection>
        <FoldingSection title="Places" difference={DIFFERENCE} summary="Five places">
          <p>inside</p>
        </FoldingSection>
        <FoldingSection title="Waivers" summary="None">
          <p>inside</p>
        </FoldingSection>
      </>,
    );
    expect(screen.queryByText('inside')).toBeNull();
    expect(screen.getByRole('button', { name: /^Health papers/ }).textContent).toContain('2 different');
    expect(screen.getByRole('button', { name: /^Waivers/ }).textContent).not.toContain('different');
    expect(screen.getByText('Different from your organization’s default settings: 7 places.')).toBeTruthy();
  });
});
