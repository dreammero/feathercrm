// Dashboard figures over the unpaid (issued or sent) proformas.

export interface UnpaidSummary {
  outstandingPaisa: number;
  overduePaisa: number;
  overdueCount: number;
}

/** A proforma is overdue the day after its due date (`today` is the Nepal business date). */
export const isOverdue = (dueDate: string | null, today: string) => dueDate !== null && dueDate < today;

export function unpaidSummary(unpaid: readonly { totalPaisa: number; dueDate: string | null }[], today: string): UnpaidSummary {
  let outstandingPaisa = 0;
  let overduePaisa = 0;
  let overdueCount = 0;
  for (const i of unpaid) {
    outstandingPaisa += i.totalPaisa;
    if (isOverdue(i.dueDate, today)) {
      overduePaisa += i.totalPaisa;
      overdueCount += 1;
    }
  }
  return { outstandingPaisa, overduePaisa, overdueCount };
}
