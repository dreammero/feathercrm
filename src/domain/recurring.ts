// Recurring proformas (PLAN.md §10): period maths and the draft a schedule produces. Pure; the job and the
// "create next draft now" action share it through db/repo/schedules.ts.
import { FREQUENCIES } from '../db/schema.ts';
import type { DocumentItem } from './document.ts';
import { addDays } from './format.ts';
import type { DraftData } from './invoice-form.ts';
import type { VatMode } from './money.ts';

export { FREQUENCIES };
export type Frequency = (typeof FREQUENCIES)[number];
export const FREQUENCY_LABELS: Record<Frequency, string> = { monthly: 'Monthly', quarterly: 'Quarterly', yearly: 'Yearly' };
const STEP: Record<Frequency, number> = { monthly: 1, quarterly: 3, yearly: 12 };

const ymd = (iso: string) => iso.split('-').map(Number) as [number, number, number];
const daysIn = (y: number, m: number) => new Date(Date.UTC(y, m, 0)).getUTCDate();
const iso = (y: number, m: number, d: number) =>
  `${String(y).padStart(4, '0')}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;

/** `months` after `from`'s month, on `day` clamped to that month's length (31 Jan + 1 → 28/29 Feb). */
function monthsLater(from: string, months: number, day: number): string {
  const [y, m] = ymd(from);
  const index = y * 12 + (m - 1) + months;
  const ny = Math.floor(index / 12);
  const nm = (index % 12) + 1;
  return iso(ny, nm, Math.min(day, daysIn(ny, nm)));
}

/** The period start after `current`. The anchor's day of month is kept, so short months cause no drift. */
export function nextPeriodStart(anchor: string, current: string, freq: Frequency): string {
  return monthsLater(current, STEP[freq], ymd(anchor)[2]);
}

/** Last day of the period that starts on `start`: the next start minus one day. */
export function periodEnd(anchor: string, start: string, freq: Frequency): string {
  return addDays(nextPeriodStart(anchor, start, freq), -1);
}

/** The Nepal date on which the job creates the draft for a period. */
export const draftDate = (start: string, leadDays: number) => addDays(start, -leadDays);

export const isDue = (start: string, leadDays: number, today: string) => today >= draftDate(start, leadDays);

/** One template line as stored in recurring_schedules.items_json. The period comes from the schedule. */
export interface ScheduleItem {
  description: string;
  reference: string | null;
  taxable: boolean;
  rate_input_paisa: number;
  qty_milli: number;
}

export const toScheduleItem = (i: DocumentItem): ScheduleItem => ({
  description: i.description,
  reference: i.reference,
  taxable: i.taxable,
  rate_input_paisa: i.rateInputPaisa,
  qty_milli: i.qtyMilli,
});

export interface ScheduleForDraft {
  clientId: string;
  projectId: string | null;
  frequency: Frequency;
  anchorDate: string;
  vatMode: VatMode;
  itemsJson: string;
  discountInputPaisa: number;
}

/** The draft for the period starting `start`: lines get that period; VAT rate and note come from Settings. */
export function scheduledDraft(s: ScheduleForDraft, start: string, defaults: { vatBps: number; noteText: string }): DraftData {
  const end = periodEnd(s.anchorDate, start, s.frequency);
  const items = JSON.parse(s.itemsJson) as ScheduleItem[];
  return {
    clientId: s.clientId,
    projectId: s.projectId,
    vatMode: s.vatMode,
    vatBps: defaults.vatBps,
    vatNotApplicable: false,
    discountInputPaisa: s.discountInputPaisa,
    dueDate: null,
    noteText: defaults.noteText,
    internalNotes: null,
    items: items.map((i) => ({
      description: i.description,
      periodFrom: start,
      periodTo: end,
      reference: i.reference,
      taxable: i.taxable,
      rateInputPaisa: i.rate_input_paisa,
      qtyMilli: i.qty_milli,
    })),
  };
}

export interface UpcomingDraft<S> {
  schedule: S;
  draftOn: string;
  periodStart: string;
  periodEnd: string;
}

/**
 * Drafts the daily job will create from today up to `days` ahead, every period of each schedule included;
 * a draft already due (draft date in the past) is listed first, as it is made at the next run.
 */
export function upcomingDrafts<S extends { nextPeriodStart: string; anchorDate: string; leadDays: number; frequency: Frequency }>(
  schedules: S[],
  today: string,
  days: number,
): UpcomingDraft<S>[] {
  const until = addDays(today, days);
  const out: UpcomingDraft<S>[] = [];
  for (const s of schedules) {
    let start = s.nextPeriodStart;
    for (let i = 0; i < 40; i++) {
      const on = draftDate(start, s.leadDays);
      if (on > until) break;
      out.push({ schedule: s, draftOn: on, periodStart: start, periodEnd: periodEnd(s.anchorDate, start, s.frequency) });
      start = nextPeriodStart(s.anchorDate, start, s.frequency);
    }
  }
  return out.sort((a, b) => a.draftOn.localeCompare(b.draftOn) || a.periodStart.localeCompare(b.periodStart));
}
