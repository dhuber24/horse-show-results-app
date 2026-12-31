// Globals are imported rather than declared ambiently: see `safe-next.test.ts`.
import { beforeEach, describe, expect, it } from '@jest/globals';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { organization } from '@/lib/organization-settings.sample';
import PaperworkClient, { type HealthRequirements } from './PaperworkClient';

// The global `jest`, whose mocks are hoisted above the imports: see
// `lib/show-companies.test.ts`.
declare const jest: typeof import('@jest/globals').jest;
jest.mock('next/navigation', () => ({ useRouter: () => ({ refresh: () => {} }) }));

const REQUIREMENTS: HealthRequirements = {
  requires_coggins: true,
  requires_health_certificate: false,
  health_certificate_valid_days: 30,
  requires_vaccination: false,
  vaccination_valid_days: 365,
  vaccination_notes: null,
  requires_physical_document_check: true,
  requires_horse_age_check: true,
  requires_class_eligibility_check: false,
};

const patches: { url: string; body: Record<string, unknown> }[] = [];
beforeEach(() => {
  patches.length = 0;
  global.fetch = jest.fn(async (url: unknown, init?: unknown) => {
    patches.push({ url: String(url), body: JSON.parse(String((init as { body: string }).body)) });
    return { ok: true, json: async () => ({}) } as Response;
  }) as unknown as typeof fetch;
});

describe('Checked at the registration desk', () => {
  it('offers class eligibility, saves it with the rest, and says so once folded', async () => {
    render(<PaperworkClient showId="show-1" initialRequirements={REQUIREMENTS} initialWaivers={[]} folding />);
    const option = screen.getByRole('checkbox', { name: /Horse and Exhibitor Class Eligibility/ });
    expect((option as HTMLInputElement).checked).toBe(false);
    await userEvent.click(option);
    const saves = screen.getAllByRole('button', { name: 'Save requirements' });
    await userEvent.click(saves[saves.length - 1]);

    await waitFor(() => expect(patches).toHaveLength(1));
    expect(patches[0].url).toBe('/api/shows/show-1');
    expect(patches[0].body).toMatchObject({ requires_class_eligibility_check: true, requires_horse_age_check: true });
    expect(
      await screen.findByText("Horse's age, Health documents in person, Horse and Exhibitor Class Eligibility"),
    ).toBeTruthy();
  });
});

/** The owner, 2026-12-30: "highlight each field that was overridden/different from their
 *  defaults". */
describe('what is different from its organization’s settings', () => {
  // It asks for a Coggins and nothing else; the show's bill asks for vaccinations.
  const its = organization({}, { bill: { requires_vaccination: true } });
  const SHOW = { ...REQUIREMENTS, requires_coggins: false, requires_vaccination: true };
  const note = () => screen.queryAllByRole('status').map((line) => line.textContent);

  it('is highlighted with the organization’s own under it, until it is the same again', async () => {
    render(
      <PaperworkClient showId="show-1" initialRequirements={SHOW} initialWaivers={[]} folding organization={its} />,
    );
    expect(note()[0]).toMatch(/^2 settings here are different from Paint & Quarter Club’s\./);
    expect(screen.getByText('Different from your organization’s default settings: required.')).toBeTruthy();
    expect(screen.getByText('From the show bill. Your organization’s default setting: not required.')).toBeTruthy();
    expect(screen.getByText('2 different')).toBeTruthy();

    await userEvent.click(screen.getByRole('checkbox', { name: /Coggins/ }));
    expect(note()[0]).toMatch(/^1 setting here is different/);
    expect(screen.queryByText(/^Different from your organization’s default settings/)).toBeNull();
  });

  it('is said of nothing at the desk, or at a show of no organization’s', () => {
    render(<PaperworkClient showId="show-1" initialRequirements={SHOW} initialWaivers={[]} />);
    expect(document.body.textContent).not.toContain('organization’s setting');
    expect(note()).toEqual([]);
  });
});
