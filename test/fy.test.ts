import { describe, expect, it } from 'vitest';
import { adToBs, bsDataLastAd, formatBs, fyOf } from '../src/domain/fy.ts';
import { todayNpt } from '../src/domain/clock.ts';

describe('fiscal year (Shrawan 1 – Ashadh end)', () => {
  it.each([
    ['2025-07-16', '2081-82'], // Ashadh 32, 2082 BS: last day of FY 2081-82
    ['2025-07-17', '2082-83'], // Shrawan 1, 2082 BS
    ['2025-10-14', '2082-83'], // sample invoice date
    ['2026-04-13', '2082-83'], // Chaitra end
    ['2026-04-14', '2082-83'], // Baisakh 1, 2083 BS: new BS year, same FY
    ['2026-07-16', '2082-83'],
    ['2026-07-17', '2083-84'],
  ])('%s is in FY %s', (ad, fy) => {
    expect(fyOf(ad)).toBe(fy);
  });
});

describe('AD → BS', () => {
  it('converts the sample date', () => {
    expect(adToBs('2025-10-14')).toEqual({ year: 2082, month: 6, day: 28 });
    expect(formatBs('2025-10-14')).toBe('2082-06-28 BS');
  });

  it('rejects malformed dates', () => {
    expect(() => fyOf('2025-13-01')).toThrow();
    expect(() => fyOf('14/10/2025')).toThrow();
  });

  it('has BS calendar data for at least two more years (update nepali-date-converter when this fails)', () => {
    const inTwoYears = new Date(Date.now() + 2 * 366 * 86_400_000).toISOString().slice(0, 10);
    expect(inTwoYears <= bsDataLastAd()).toBe(true);
  });
});

describe('todayNpt (UTC+5:45)', () => {
  it('rolls over at 18:15 UTC', () => {
    expect(todayNpt(new Date('2026-12-04T18:14:59Z'))).toBe('2026-12-04');
    expect(todayNpt(new Date('2026-12-04T18:15:00Z'))).toBe('2026-12-05');
  });
});
