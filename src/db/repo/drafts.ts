// The stored form of a draft: header columns with computed totals, and its lines. Shared by the editor,
// Duplicate and recurring drafts, so every path stores totals the same way.
import { computeTotals } from '../../domain/money.ts';
import { ulid } from '../../domain/ids.ts';
import type { DraftData } from '../../domain/invoice-form.ts';
import { amountInWords } from '../../domain/words.ts';
import type { invoiceItems } from '../schema.ts';

export function draftRows(id: string, data: DraftData, now: string) {
  const t = computeTotals({
    mode: data.vatMode,
    vatBps: data.vatBps,
    vatNotApplicable: data.vatNotApplicable,
    discountPaisa: data.discountInputPaisa,
    lines: data.items.map((i) => ({ ratePaisa: i.rateInputPaisa, qtyMilli: i.qtyMilli, taxable: i.taxable })),
  });
  const { items, ...header } = data;
  const columns = {
    ...header,
    subtotalPaisa: t.subtotal,
    discountPaisa: t.discount,
    taxablePaisa: t.taxable,
    vatPaisa: t.vat,
    totalPaisa: t.total,
    amountInWords: amountInWords(t.total),
    updatedAt: now,
  };
  const lines: (typeof invoiceItems.$inferInsert)[] = items.map((item, i) => ({
    id: ulid(),
    invoiceId: id,
    position: i + 1,
    ...item,
    ratePaisa: t.lines[i]?.ratePaisa ?? 0,
    amountPaisa: t.lines[i]?.amountPaisa ?? 0,
    createdAt: now,
    updatedAt: now,
  }));
  return { columns, lines };
}
