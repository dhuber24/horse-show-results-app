// Globals are imported rather than declared ambiently: see `safe-next.test.ts`.
import { describe, expect, it } from '@jest/globals';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ComponentProps } from 'react';
import { organization } from '@/lib/organization-settings.sample';
import LodgingClient from './LodgingClient';

// The global `jest`, whose mocks are hoisted above the imports: see
// `lib/show-companies.test.ts`.
declare const jest: typeof import('@jest/globals').jest;
jest.mock('next/navigation', () => ({ useRouter: () => ({ refresh: () => {} }) }));

const SHOW: ComponentProps<typeof LodgingClient> = {
  showId: 's1',
  initialFees: [],
  initialStallPeriods: [],
  initialStallPerHorse: false,
  initialStallInspectionRequired: false,
  initialStallInspectionFeeCents: null,
  allFeeCodes: [],
  initialShavingsBanOutside: true,
  initialStallingNotes: '',
  initialStallsOpenDate: '',
  initialStallsOpenTime: '',
  showStartDate: '2027-06-11',
  showEndDate: '2027-06-13',
};

/** The owner, 2026-12-30: "highlight each field that was overridden/different from their
 *  defaults". */
describe('what is different from its organization’s settings on Lodging & Boarding', () => {
  it('is highlighted as it is edited, the bill’s word among it', async () => {
    const its = organization({ stall_per_horse_required: true }, { bill: { shavings_ban_outside: true } });
    render(<LodgingClient {...SHOW} organization={its} />);
    expect(screen.getByText(/^2 settings here are different from Paint & Quarter Club’s/)).toBeTruthy();
    expect(screen.getByText(/^From the show bill\. Your organization’s default setting: /)).toBeTruthy();
    expect(screen.getByText(/^Different from your organization’s default settings: /)).toBeTruthy();

    await userEvent.click(screen.getByRole('checkbox', { name: /own stall/i }));
    expect(screen.getByText(/^1 setting here is different/)).toBeTruthy();
    expect(screen.queryByText(/^Different from your organization’s default settings: /)).toBeNull();
  });

  it('is nothing at a show of no organization’s', () => {
    render(<LodgingClient {...SHOW} />);
    expect(document.body.textContent).not.toContain('organization’s setting');
  });
});

/** The owner, 2026-12-30: "Stall periods should automatically add a default Full Show stall
 *  period. The only way it should be ignored is if the user clicks the Skip button." */
describe('a show with no stall period', () => {
  it('starts with Full show, from the day before to the last day', () => {
    render(<LodgingClient {...SHOW} startsWithFullShow />);
    expect(screen.getByText(/^Every show starts with a Full show period/)).toBeTruthy();
    expect(screen.getByDisplayValue('Full show')).toBeTruthy();
    expect(screen.getByDisplayValue('2027-06-10')).toBeTruthy();
    expect(screen.getAllByDisplayValue('2027-06-13').length).toBeGreaterThan(0);
  });

  it('has none once the step was skipped', () => {
    render(<LodgingClient {...SHOW} />);
    expect(screen.queryByDisplayValue('Full show')).toBeNull();
  });
});
