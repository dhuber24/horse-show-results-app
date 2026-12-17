// Globals are imported rather than declared ambiently: see `safe-next.test.ts`.
import { describe, expect, it } from '@jest/globals';

import {
  allowedStatuses,
  forStatuses,
  isRiderStatus,
  riderStatusLabel,
  RIDER_STATUSES,
  statusMismatch,
} from './rider-status';

describe('rider status', () => {
  it('is one of three, read in words', () => {
    expect(RIDER_STATUSES).toEqual(['youth', 'amateur', 'open']);
    expect(riderStatusLabel('amateur')).toBe('Amateur/Non-Pro');
    expect(riderStatusLabel(null)).toBeNull();
    expect(riderStatusLabel('professional')).toBeNull();
    expect(isRiderStatus('open')).toBe(true);
    expect(isRiderStatus('')).toBe(false);
  });

  it('lets every status into a division with no list, or all three', () => {
    expect(allowedStatuses(null)).toBeNull();
    expect(allowedStatuses([])).toBeNull();
    expect(allowedStatuses(['open', 'youth', 'amateur'])).toBeNull();
    expect(allowedStatuses(['open', 'youth'])).toEqual(['youth', 'open']);
  });

  it('says who a division is for', () => {
    expect(forStatuses(['amateur'])).toBe('for Amateur/Non-Pro riders');
    expect(forStatuses(['open', 'youth'])).toBe('for Youth or Open riders');
  });
});

describe('statusMismatch', () => {
  const amateurOnly = { allowed: ['amateur' as const], words: 'for Amateur/Non-Pro riders' };

  it("says why the desk's rider may not enter", () => {
    expect(statusMismatch(amateurOnly, 'open', 'Sam Reed', 'Amateur')).toBe(
      "The Amateur division is for Amateur/Non-Pro riders. Sam Reed's rider status is Open.",
    );
    expect(statusMismatch(amateurOnly, null, 'Sam Reed', null)).toBe(
      'This division is for Amateur/Non-Pro riders. Sam Reed has no rider status on file.',
    );
  });

  it('is quiet for a rider the division lets in, or a division open to all', () => {
    expect(statusMismatch(amateurOnly, 'amateur', 'Sam Reed', 'Amateur')).toBeNull();
    expect(statusMismatch(null, 'open', 'Sam Reed', 'Amateur')).toBeNull();
  });
});
