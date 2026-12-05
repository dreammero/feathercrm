// Money is integer paisa, VAT is basis points (1300 = 13%), quantity is thousandths (1000 = 1). PLAN.md §7.
// Every multiplication goes through BigInt, so products never lose precision; results must fit in a safe integer.

export type VatMode = 'exclusive' | 'inclusive';

export interface LineInput {
  /** As entered: net in exclusive mode, gross (VAT included) for taxable lines in inclusive mode. */
  ratePaisa: number;
  qtyMilli: number;
  taxable: boolean;
}

export interface TotalsInput {
  mode: VatMode;
  vatBps: number;
  vatNotApplicable: boolean;
  /** As entered, in the same mode as the lines. */
  discountPaisa: number;
  lines: LineInput[];
}

export interface Totals {
  /** VAT-exclusive rate and amount per line, as printed. */
  lines: { ratePaisa: number; amountPaisa: number }[];
  subtotal: number;
  discount: number;
  taxable: number;
  vat: number;
  total: number;
  /** What the entered discount may reduce (taxable lines, or all lines when VAT is not applicable), in entry terms. */
  discountBase: number;
}

/** round(n / d), halves up; n ≥ 0, d > 0. */
export function roundHalfUp(n: bigint, d: bigint): number {
  const q = (2n * n + d) / (2n * d);
  if (q > BigInt(Number.MAX_SAFE_INTEGER)) throw new RangeError('Amount too large.');
  return Number(q);
}

const big = BigInt;
const sum = (xs: number[]) => xs.reduce((a, b) => a + b, 0);
const lineAmount = (l: LineInput) => roundHalfUp(big(l.ratePaisa) * big(l.qtyMilli), 1000n);

export function computeTotals(input: TotalsInput): Totals {
  const taxable = (l: LineInput) => l.taxable && !input.vatNotApplicable;
  const entered = input.lines.map(lineAmount);
  const discountBase = sum(entered.filter((_, i) => input.vatNotApplicable || taxable(input.lines[i] as LineInput)));
  const discountEntered = Math.min(input.discountPaisa, discountBase);
  const nonTaxableTotal = sum(entered.filter((_, i) => !taxable(input.lines[i] as LineInput)));

  if (input.mode === 'exclusive' || input.vatNotApplicable) {
    const taxableAmt = discountBase - (input.vatNotApplicable ? 0 : discountEntered);
    const vat = input.vatNotApplicable ? 0 : roundHalfUp(big(taxableAmt) * big(input.vatBps), 10000n);
    const subtotal = sum(entered);
    return {
      lines: input.lines.map((l, i) => ({ ratePaisa: l.ratePaisa, amountPaisa: entered[i] ?? 0 })),
      subtotal,
      discount: discountEntered,
      taxable: input.vatNotApplicable ? 0 : taxableAmt,
      vat,
      total: subtotal - discountEntered + vat,
      discountBase,
    };
  }

  // Inclusive: taxable lines carry VAT inside. Taxable + VAT equals the entered gross exactly.
  const divisor = big(10000 + input.vatBps);
  const grossTaxable = discountBase - discountEntered;
  const taxableAmt = roundHalfUp(big(grossTaxable) * 10000n, divisor);
  const netLines = allocateNet(
    entered.map((g, i) => (taxable(input.lines[i] as LineInput) ? g : 0)),
    divisor,
  );
  const lines = input.lines.map((l, i) => {
    if (!taxable(l)) return { ratePaisa: l.ratePaisa, amountPaisa: entered[i] ?? 0 };
    const amount = netLines[i] ?? 0;
    return { ratePaisa: roundHalfUp(big(amount) * 1000n, big(l.qtyMilli)), amountPaisa: amount };
  });
  const netTaxableLines = sum(netLines);
  return {
    lines,
    subtotal: netTaxableLines + nonTaxableTotal,
    discount: netTaxableLines - taxableAmt,
    taxable: taxableAmt,
    vat: grossTaxable - taxableAmt,
    total: nonTaxableTotal + grossTaxable,
    discountBase,
  };
}

/** Net (VAT-exclusive) line amounts whose sum is round(Σ gross × 10000 / divisor), by largest remainder. */
function allocateNet(gross: number[], divisor: bigint): number[] {
  const target = roundHalfUp(big(sum(gross)) * 10000n, divisor);
  const parts = gross.map((g, i) => {
    const n = big(g) * 10000n;
    return { i, floor: Number(n / divisor), rem: n % divisor };
  });
  let extra = target - sum(parts.map((p) => p.floor));
  const order = [...parts].filter((p) => gross[p.i] !== 0).sort((a, b) => (a.rem === b.rem ? a.i - b.i : a.rem > b.rem ? -1 : 1));
  const out = parts.map((p) => p.floor);
  for (const p of order) {
    if (extra <= 0) break;
    out[p.i] = (out[p.i] ?? 0) + 1;
    extra--;
  }
  return out;
}

// ---------- input and display ----------

/** "17,000.00" → 1700000 paisa; null when not a non-negative amount with at most 2 decimals. */
export function parseMoney(text: string): number | null {
  const v = text.replace(/[,\s]/g, '');
  const m = /^(\d{1,13})(?:\.(\d{1,2}))?$/.exec(v);
  if (!m) return null;
  return Number(m[1]) * 100 + Number((m[2] ?? '').padEnd(2, '0'));
}

/** "1.5" → 1500; null unless > 0 with at most 3 decimals. */
export function parseQty(text: string): number | null {
  const m = /^(\d{1,7})(?:\.(\d{1,3}))?$/.exec(text.trim());
  if (!m) return null;
  const milli = Number(m[1]) * 1000 + Number((m[2] ?? '').padEnd(3, '0'));
  return milli > 0 ? milli : null;
}

/** Paisa → "1,25,000.00" (Indian grouping) or "125,000.00". */
export function formatPaisa(paisa: number, indian: boolean): string {
  const rupees = String(Math.floor(paisa / 100));
  const fraction = String(paisa % 100).padStart(2, '0');
  let grouped: string;
  if (indian && rupees.length > 3) {
    const head = rupees.slice(0, -3).replace(/\B(?=(\d{2})+(?!\d))/g, ',');
    grouped = `${head},${rupees.slice(-3)}`;
  } else grouped = rupees.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  return `${grouped}.${fraction}`;
}

/** Paisa → value for an input field ("15044.25"). */
export const paisaInput = (paisa: number) => `${Math.floor(paisa / 100)}.${String(paisa % 100).padStart(2, '0')}`;

/** Thousandths → "1", "2.5", "0.125". */
export function formatQty(milli: number): string {
  const whole = Math.floor(milli / 1000);
  const frac = String(milli % 1000)
    .padStart(3, '0')
    .replace(/0+$/, '');
  return frac ? `${whole}.${frac}` : String(whole);
}

/** Basis points → "13" or "12.5". */
export function formatPercent(bps: number): string {
  const frac = String(bps % 100)
    .padStart(2, '0')
    .replace(/0+$/, '');
  return frac ? `${Math.floor(bps / 100)}.${frac}` : String(Math.floor(bps / 100));
}
