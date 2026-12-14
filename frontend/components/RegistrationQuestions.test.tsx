// Globals are imported rather than declared ambiently: see `safe-next.test.ts`.
import { describe, expect, it } from '@jest/globals';
import { render, screen } from '@testing-library/react';
import RegistrationQuestions from './RegistrationQuestions';

/** The questions of a show running Friday, October 2 to Sunday the 4th. */
function draw(entryDeadline: string, selfEntryClosesOn = '') {
  const nothing = () => undefined;
  render(
    <RegistrationQuestions
      entryDeadline={entryDeadline}
      selfEntryCloses={selfEntryClosesOn ? 'on_date' : 'class_start'}
      selfEntryClosesOn={selfEntryClosesOn}
      endDate="2026-10-04"
      onEntryDeadline={nothing}
      onSelfEntryCloses={nothing}
      onSelfEntryClosesOn={nothing}
    />,
  );
  return screen.getByLabelText(/last day exhibitors can sign up for the show online/) as HTMLInputElement;
}

describe('the last day to sign up online', () => {
  it.each(['2026-09-20', '2026-10-02', '2026-10-04'])('may be any day up to the show’s last: %s', (day) => {
    const box = draw(day);
    expect(box.max).toBe('2026-10-04');
    expect(box.getAttribute('aria-invalid')).toBeNull();
    expect(screen.getByText(/even while the show is In Progress/)).toBeTruthy();
  });

  it('may not be after the show is over', () => {
    expect(draw('2026-10-05').getAttribute('aria-invalid')).toBe('true');
    expect(screen.getByText('This can be no later than the show’s last day.')).toBeTruthy();
  });
});

describe('class changes closing before sign-up does', () => {
  it('is pointed out, since the office enters whoever signs up after', () => {
    draw('2026-10-04', '2026-10-01');
    expect(screen.getByText(/Sign-up stays open through Sun, Oct 4\./)).toBeTruthy();
  });

  it('goes unsaid the other way round', () => {
    draw('2026-10-01', '2026-10-04');
    expect(screen.queryByText(/Sign-up stays open through/)).toBeNull();
  });
});
