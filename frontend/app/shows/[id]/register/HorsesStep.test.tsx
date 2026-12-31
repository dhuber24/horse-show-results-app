// Globals are imported rather than declared ambiently: see `safe-next.test.ts`.
import { describe, expect, it } from '@jest/globals';
import { render, screen } from '@testing-library/react';

import HorsesStep from './HorsesStep';

// The global `jest`, whose mocks are hoisted above the imports: see
// `lib/show-companies.test.ts`.
declare const jest: typeof import('@jest/globals').jest;
jest.mock('next/navigation', () => ({ useRouter: () => ({ refresh: () => {} }) }));

/** A horse needs papers with every association the show runs under (the owner, 2026-12-30:
 *  "Horses and Riders both need papers and memberships for ALL breeds/clubs, not just
 *  one"). */
const draw = (papersWith: string[], missing: string[] = []) =>
  render(
    <HorsesStep
      showId="s1"
      horses={[
        {
          id: 'h1',
          name: 'Dusty',
          registrations: ['APHA'],
          registration_flags: missing.map((code) => ({
            code: 'HORSE_REGISTRATION_MISSING',
            association_code: code,
            message: `No ${code} registration number on file.`,
          })),
        },
      ]}
      needsRelationship={false}
      papersWith={papersWith}
    />,
  );

describe('the papers a show asks for', () => {
  it('are with every one of its associations, and a horse is short of each it has none with', () => {
    draw(['APHA', 'AQHA', 'NSBA'], ['AQHA', 'NSBA']);
    expect(screen.getByText('Every horse needs papers with APHA, AQHA and NSBA, checked at the desk.')).toBeTruthy();
    expect(screen.getByText('No AQHA, NSBA numbers on file.')).toBeTruthy();
  });

  it('are none where it checks none', () => {
    draw([]);
    expect(screen.getByText('This show asks for no registration papers.')).toBeTruthy();
  });
});
