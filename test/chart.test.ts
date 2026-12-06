// Dashboard chart: the last 12 months of issued and paid amounts, a clean axis, compact labels.
import { describe, expect, it } from 'vitest';
import { compactAmount, monthlySeries, niceTicks } from '../src/domain/chart.ts';
import { MonthlyChart } from '../src/views/chart.tsx';

describe('monthly series', () => {
  it('lists the last 12 months up to this month (Nepal date), oldest first, with zero for empty months', () => {
    const s = monthlySeries(
      [
        { month: '2026-12', paisa: 1_700_000 },
        { month: '2026-03', paisa: 500_00 },
        { month: '2025-12', paisa: 999 }, // 12 months before: outside
      ],
      [{ month: '2026-11', paisa: 1_000_000 }],
      '2026-12-06',
    );
    expect(s).toHaveLength(12);
    expect(s[0]).toEqual({ month: '2026-01', label: 'Jan', year: '2026', issuedPaisa: 0, paidPaisa: 0 });
    expect(s.at(-1)).toEqual({ month: '2026-12', label: 'Dec', year: '2026', issuedPaisa: 1_700_000, paidPaisa: 0 });
    expect(s.find((m) => m.month === '2026-03')?.issuedPaisa).toBe(500_00);
    expect(s.find((m) => m.month === '2026-11')?.paidPaisa).toBe(1_000_000);
  });

  it('crosses the year boundary', () => {
    const s = monthlySeries([], [], '2027-02-01');
    expect(s.map((m) => m.month).slice(0, 2)).toEqual(['2026-03', '2026-04']);
    expect(s.at(-1)?.month).toBe('2027-02');
  });
});

describe('axis ticks', () => {
  it('rounds the top up to a clean step and splits it into 4', () => {
    expect(niceTicks(0)).toEqual([0, 1, 2, 3, 4]);
    expect(niceTicks(9_500_00)).toEqual([0, 2_500_00, 5_000_00, 7_500_00, 10_000_00]);
    expect(niceTicks(1_934_000_00)).toEqual([0, 500_000_00, 1_000_000_00, 1_500_000_00, 2_000_000_00]);
    expect(niceTicks(3_100_00)).toEqual([0, 1_000_00, 2_000_00, 3_000_00, 4_000_00]);
  });
});

describe('compact amounts (paisa → rupees)', () => {
  it('uses thousand, lakh and crore with Indian grouping', () => {
    expect(compactAmount(0, true)).toBe('0');
    expect(compactAmount(950_00, true)).toBe('950');
    expect(compactAmount(25_000_00, true)).toBe('25K');
    expect(compactAmount(1_50_000_00, true)).toBe('1.5L');
    expect(compactAmount(2_00_00_000_00, true)).toBe('2Cr');
  });
  it('uses thousand and million otherwise', () => {
    expect(compactAmount(1_500_000_00, false)).toBe('1.5M');
    expect(compactAmount(150_000_00, false)).toBe('150K');
  });
});

describe('monthly chart view', () => {
  it('says so instead of drawing an axis of amounts when nothing was issued or paid', async () => {
    const html = String(await MonthlyChart({ points: monthlySeries([], [], '2026-12-05'), indian: false }));
    expect(html).toContain('No proformas issued or paid in the last 12 months.');
    expect(html).not.toMatch(/text-anchor="end">\d/);
    expect(html).not.toContain('<path class="bar');
  });
});
