// Dashboard chart maths: the last months of issued and paid amounts, a clean axis, compact amount labels.
// Amounts stay integer paisa; floats appear only in the label text.

export interface MonthTotal {
  /** YYYY-MM */
  month: string;
  paisa: number;
}

export interface MonthPoint {
  month: string;
  label: string;
  year: string;
  issuedPaisa: number;
  paidPaisa: number;
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** The `count` calendar months (AD) ending with the month of `today` (YYYY-MM-DD, Nepal date), oldest first. */
export function lastMonths(today: string, count = 12): string[] {
  const year = Number(today.slice(0, 4));
  const month = Number(today.slice(5, 7)) - 1;
  return Array.from({ length: count }, (_, i) => {
    const m = year * 12 + month - (count - 1 - i);
    return `${Math.floor(m / 12)}-${String((m % 12) + 1).padStart(2, '0')}`;
  });
}

export function monthlySeries(issued: MonthTotal[], paid: MonthTotal[], today: string, count = 12): MonthPoint[] {
  const sum = (rows: MonthTotal[]) => {
    const map = new Map<string, number>();
    for (const r of rows) map.set(r.month, (map.get(r.month) ?? 0) + r.paisa);
    return map;
  };
  const i = sum(issued);
  const p = sum(paid);
  return lastMonths(today, count).map((month) => ({
    month,
    label: MONTHS[Number(month.slice(5)) - 1] ?? month,
    year: month.slice(0, 4),
    issuedPaisa: i.get(month) ?? 0,
    paidPaisa: p.get(month) ?? 0,
  }));
}

/** 0 and four even steps up to a clean top at or above `max` (steps of 1, 2, 2.5 or 5 × 10ⁿ). */
export function niceTicks(max: number, steps = 4): number[] {
  if (max <= 0) return Array.from({ length: steps + 1 }, (_, i) => i);
  const raw = max / steps;
  const magnitude = 10 ** Math.floor(Math.log10(raw));
  const step = ([1, 2, 2.5, 5, 10].find((f) => f * magnitude >= raw) ?? 10) * magnitude;
  return Array.from({ length: steps + 1 }, (_, i) => Math.round(step * i));
}

const trim = (n: number) => (Math.round(n * 10) / 10).toString();

/** Paisa as a short rupee label: 25K, 1.5L, 2Cr (Indian grouping) or 25K, 1.5M. */
export function compactAmount(paisa: number, indian: boolean): string {
  const rupees = paisa / 100;
  const units: [number, string][] = indian
    ? [
        [1e7, 'Cr'],
        [1e5, 'L'],
        [1e3, 'K'],
      ]
    : [
        [1e9, 'B'],
        [1e6, 'M'],
        [1e3, 'K'],
      ];
  const unit = units.find(([size]) => Math.abs(rupees) >= size);
  return unit ? `${trim(rupees / unit[0])}${unit[1]}` : trim(rupees);
}
