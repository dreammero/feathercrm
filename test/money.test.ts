import { describe, expect, it } from 'vitest';
import {
  computeTotals,
  formatPaisa,
  formatQty,
  parseMoney,
  parseQty,
  roundHalfUp,
  type LineInput,
  type TotalsInput,
} from '../src/domain/money.ts';
import { amountInWords } from '../src/domain/words.ts';

const line = (rate: number, opts: Partial<LineInput> = {}): LineInput => ({
  ratePaisa: rate,
  qtyMilli: 1000,
  taxable: true,
  ...opts,
});
const input = (lines: LineInput[], opts: Partial<TotalsInput> = {}): TotalsInput => ({
  mode: 'exclusive',
  vatBps: 1300,
  vatNotApplicable: false,
  discountPaisa: 0,
  lines,
  ...opts,
});

describe('roundHalfUp', () => {
  it('rounds halves up and is exact beyond 2^53', () => {
    expect(roundHalfUp(5n, 10n)).toBe(1);
    expect(roundHalfUp(4n, 10n)).toBe(0);
    expect(roundHalfUp(15n, 10n)).toBe(2);
    expect(roundHalfUp(17_000_000_000n, 11300n)).toBe(1_504_425);
    expect(roundHalfUp(90_000_000_000_000_005n, 10n)).toBe(9_000_000_000_000_001); // the product itself is beyond 2^53
    expect(() => roundHalfUp(10n ** 17n, 1n)).toThrow(/too large/);
  });
});

describe('VAT-inclusive (the Hotel Niwas sample)', () => {
  it('17,000.00 gross → taxable 15,044.25, VAT 1,955.75, total 17,000.00', () => {
    const t = computeTotals(input([line(1_700_000)], { mode: 'inclusive' }));
    expect(t).toMatchObject({ subtotal: 1_504_425, discount: 0, taxable: 1_504_425, vat: 195_575, total: 1_700_000 });
    expect(t.lines).toEqual([{ ratePaisa: 1_504_425, amountPaisa: 1_504_425 }]);
    expect(amountInWords(t.total)).toBe('Seventeen thousand rupees only');
  });

  it('keeps taxable + VAT equal to the entered gross with several lines and a discount', () => {
    const t = computeTotals(
      input([line(1_000_001), line(333_333, { qtyMilli: 3000 }), line(50_000, { taxable: false })], {
        mode: 'inclusive',
        discountPaisa: 100_000,
      }),
    );
    const grossTaxable = 1_000_001 + 999_999 - 100_000;
    expect(t.taxable + t.vat).toBe(grossTaxable);
    expect(t.total).toBe(grossTaxable + 50_000);
    expect(t.lines.reduce((s, l) => s + l.amountPaisa, 0)).toBe(t.subtotal);
    expect(t.subtotal - t.discount + t.vat).toBe(t.total);
    expect(t.lines[2]).toEqual({ ratePaisa: 50_000, amountPaisa: 50_000 });
  });
});

describe('VAT-exclusive', () => {
  it('Plant Basti: non-taxable dues plus one taxable line', () => {
    const t = computeTotals(input([line(649_280, { taxable: false }), line(600_000)]));
    expect(t).toMatchObject({ subtotal: 1_249_280, discount: 0, taxable: 600_000, vat: 78_000, total: 1_327_280 });
  });

  it('multiplies rate by quantity with half-up rounding', () => {
    const t = computeTotals(input([line(333, { qtyMilli: 1500 })]));
    expect(t.lines[0]).toEqual({ ratePaisa: 333, amountPaisa: 500 }); // 499.5 → 500
  });

  it('applies the discount to taxable lines only, before VAT', () => {
    const t = computeTotals(input([line(1_000_000), line(500_000, { taxable: false })], { discountPaisa: 100_000 }));
    expect(t).toMatchObject({ subtotal: 1_500_000, discount: 100_000, taxable: 900_000, vat: 117_000, total: 1_517_000 });
    expect(t.discountBase).toBe(1_000_000);
  });

  it('caps the discount at its base and reports the base', () => {
    const t = computeTotals(input([line(10_000)], { discountPaisa: 50_000 }));
    expect(t.discountBase).toBe(10_000);
    expect(t).toMatchObject({ discount: 10_000, taxable: 0, vat: 0, total: 0 });
  });
});

describe('VAT not applicable', () => {
  it('makes every line non-taxable and lets the discount reduce all lines', () => {
    for (const mode of ['exclusive', 'inclusive'] as const) {
      const t = computeTotals(input([line(1_000_000), line(200_000)], { mode, vatNotApplicable: true, discountPaisa: 50_000 }));
      expect(t).toMatchObject({
        subtotal: 1_200_000,
        discount: 50_000,
        taxable: 0,
        vat: 0,
        total: 1_150_000,
        discountBase: 1_200_000,
      });
    }
  });
});

describe('property: totals are consistent for 10,000 random invoices', () => {
  // Small deterministic PRNG so failures are reproducible.
  let seed = 42;
  const rand = (max: number) => {
    seed = (seed * 1_103_515_245 + 12_345) % 2 ** 31;
    return seed % max;
  };

  it('holds in both modes', () => {
    for (let i = 0; i < 10_000; i++) {
      const lines = Array.from({ length: 1 + rand(6) }, () =>
        line(rand(10_000_000), { qtyMilli: 1 + rand(5000), taxable: rand(4) !== 0 }),
      );
      const mode = rand(2) ? 'inclusive' : 'exclusive';
      const inp = input(lines, {
        mode,
        vatBps: [1300, 0, 500][rand(3)] ?? 1300,
        vatNotApplicable: rand(10) === 0,
        discountPaisa: rand(3) ? 0 : rand(500_000),
      });
      const t = computeTotals(inp);
      const nonTaxable = t.lines.reduce((s, l, idx) => s + (lines[idx]?.taxable && !inp.vatNotApplicable ? 0 : l.amountPaisa), 0);
      expect(t.lines.reduce((s, l) => s + l.amountPaisa, 0)).toBe(t.subtotal);
      expect(t.subtotal - t.discount + t.vat).toBe(t.total);
      expect(t.taxable + t.vat + nonTaxable - (inp.vatNotApplicable ? t.discount : 0)).toBe(t.total);
      expect(t.discount).toBeLessThanOrEqual(t.discountBase);
      if (inp.discountPaisa === 0) expect(t.discount).toBe(0); // the net line split must not invent a discount
      expect(Math.min(t.subtotal, t.discount, t.taxable, t.vat, t.total)).toBeGreaterThanOrEqual(0);
      if (mode === 'inclusive' && !inp.vatNotApplicable) {
        const grossTaxable = lines.reduce(
          (s, l) => s + (l.taxable ? roundHalfUp(BigInt(l.ratePaisa) * BigInt(l.qtyMilli), 1000n) : 0),
          0,
        );
        expect(t.taxable + t.vat).toBe(grossTaxable - Math.min(inp.discountPaisa, grossTaxable));
      }
    }
  });
});

describe('parsing and formatting', () => {
  it('parses money as typed', () => {
    expect(parseMoney('17,000.00')).toBe(1_700_000);
    expect(parseMoney('1,25,000.5')).toBe(12_500_050);
    expect(parseMoney(' 15044.25 ')).toBe(1_504_425);
    expect(parseMoney('0')).toBe(0);
    for (const bad of ['', '-5', '1.234', 'abc', '1e5', '12..5']) expect(parseMoney(bad)).toBeNull();
  });

  it('parses quantities in thousandths', () => {
    expect(parseQty('1')).toBe(1000);
    expect(parseQty('0.5')).toBe(500);
    expect(parseQty('2.125')).toBe(2125);
    for (const bad of ['', '0', '-1', '1.2345', 'x']) expect(parseQty(bad)).toBeNull();
  });

  it('formats with Indian or Western grouping', () => {
    expect(formatPaisa(12_500_000, true)).toBe('1,25,000.00');
    expect(formatPaisa(12_500_000, false)).toBe('125,000.00');
    expect(formatPaisa(1_504_425, true)).toBe('15,044.25');
    expect(formatPaisa(5, true)).toBe('0.05');
    expect(formatPaisa(123_456_789_01, true)).toBe('12,34,56,789.01');
    expect(formatQty(1000)).toBe('1');
    expect(formatQty(2500)).toBe('2.5');
    expect(formatQty(125)).toBe('0.125');
  });
});

describe('amount in words (Indian system)', () => {
  it.each([
    [1_700_000, 'Seventeen thousand rupees only'],
    [12_500_050, 'One lakh twenty-five thousand rupees and fifty paisa only'],
    [75, 'Seventy-five paisa only'],
    [100, 'One rupee only'],
    [101, 'One rupee and one paisa only'],
    [0, 'Zero rupees only'],
    [123_456_789_01, 'Twelve crore thirty-four lakh fifty-six thousand seven hundred eighty-nine rupees and one paisa only'],
    [120_000_000_000, 'One hundred twenty crore rupees only'],
    [1_327_280, 'Thirteen thousand two hundred seventy-two rupees and eighty paisa only'],
    [10_000_000, 'One lakh rupees only'],
    [1_000_000_000, 'One crore rupees only'],
  ])('%i paisa → %s', (paisa, words) => {
    expect(amountInWords(paisa)).toBe(words);
  });
});
