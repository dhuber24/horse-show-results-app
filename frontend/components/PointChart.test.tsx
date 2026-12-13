// Globals are imported rather than declared ambiently: see `safe-next.test.ts`.
import { describe, expect, it } from '@jest/globals';
import { useState } from 'react';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

import type { ChartDraft } from '@/lib/high-point';
import { ChartGridEditor } from './PointChart';

function Editor({ starts }: { starts: number[] }) {
  const [chart, setChart] = useState<ChartDraft>({
    places: 1,
    bands: starts.map((n) => ({ minEntries: String(n), points: ['1'] })),
  });
  return <ChartGridEditor chart={chart} onChange={setChart} />;
}

const from = (row: number) => screen.getByLabelText(`Row ${row}: smallest class size`) as HTMLInputElement;
const to = (row: number) => screen.getByLabelText(`Row ${row}: largest class size`) as HTMLInputElement;

async function retype(box: HTMLInputElement, text: string) {
  const user = userEvent.setup();
  await user.clear(box);
  await user.type(box, text);
  await user.tab();
}

describe('the class sizes of a chart', () => {
  it('fills in the second box as the first is typed', async () => {
    render(<Editor starts={[1, 2, 3]} />);
    await retype(from(2), '14');
    expect(to(2).value).toBe('14');
    expect(from(3).value).toBe('15');
  });

  it('a mistyped size leaves the rows below where they were', async () => {
    render(<Editor starts={[3, 5, 20, 30]} />);
    await retype(from(1), '144{Backspace}');
    expect([to(1).value, from(2).value, from(3).value, from(4).value]).toEqual(['14', '15', '20', '30']);
  });

  it('a range typed in the second box stands', async () => {
    render(<Editor starts={[5, 6, 7]} />);
    await retype(to(1), '14');
    expect([from(1).value, to(1).value, from(2).value]).toEqual(['5', '14', '15']);
  });

  it('a second box left smaller than the first becomes the same', async () => {
    render(<Editor starts={[5, 10]} />);
    await retype(to(1), '2');
    expect([to(1).value, from(2).value]).toEqual(['5', '6']);
  });
});
