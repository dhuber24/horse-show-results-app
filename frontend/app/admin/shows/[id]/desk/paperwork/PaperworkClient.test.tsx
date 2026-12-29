// Globals are imported rather than declared ambiently: see `safe-next.test.ts`.
import { beforeEach, describe, expect, it } from '@jest/globals';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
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
