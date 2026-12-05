// Bikram Sambat dates and the Nepali fiscal year (Shrawan 1 – Ashadh end).
// nepali-date-converter: months are 0-indexed and it reads local-time getters, so dates are passed as local noon,
// which gives the same calendar day under both local and UTC getters. Its data ends at 2090-12-30 BS.
import NepaliDate from 'nepali-date-converter';

const ISO_DATE = /^(\d{4})-(\d{2})-(\d{2})$/;
const SHRAWAN = 4;

export interface BsDate {
  year: number;
  month: number; // 1 = Baisakh … 12 = Chaitra
  day: number;
}

function toLocalNoon(ad: string): Date {
  const m = ISO_DATE.exec(ad);
  if (!m) throw new Error(`Invalid date: ${ad}`);
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const date = new Date(y, mo - 1, d, 12);
  if (date.getMonth() !== mo - 1 || date.getDate() !== d) throw new Error(`Invalid date: ${ad}`);
  return date;
}

const pad = (n: number) => String(n).padStart(2, '0');

export function adToBs(ad: string): BsDate {
  const bs = new NepaliDate(toLocalNoon(ad)).getBS();
  return { year: bs.year, month: bs.month + 1, day: bs.date };
}

/** "2082-06-28 BS" */
export function formatBs(ad: string): string {
  const { year, month, day } = adToBs(ad);
  return `${year}-${pad(month)}-${pad(day)} BS`;
}

/** Fiscal year label for an AD date, e.g. "2082-83". */
export function fyOf(ad: string): string {
  const { year, month } = adToBs(ad);
  const start = month >= SHRAWAN ? year : year - 1;
  return `${start}-${pad((start + 1) % 100)}`;
}

export const FY_LABEL = /^(\d{4})-(\d{2})$/;

export function isFyLabel(fy: string): boolean {
  const m = FY_LABEL.exec(fy);
  return !!m && (Number(m[1]) + 1) % 100 === Number(m[2]);
}

/** Last AD date the BS calendar data covers (last day of Chaitra of the library's last year). */
export function bsDataLastAd(): string {
  for (let year = 2200; year > 2080; year--) {
    try {
      const ad = new NepaliDate(year, 11, 30).getAD();
      return `${ad.year}-${pad(ad.month + 1)}-${pad(ad.date)}`;
    } catch {
      // year outside the library's data
    }
  }
  throw new Error('nepali-date-converter has no data');
}
