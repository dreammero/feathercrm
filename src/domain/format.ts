// Dates as printed on the proforma: "October 14, 2025", periods "(From Sep 21, 2025 - Sep 20, 2026)".
// Month names are spelled here (not Intl) so the server, the browser and the tests print the same text.
import type { DateStyle } from '../db/schema.ts';
import { adToBs, formatBs } from './fy.ts';

const MONTHS = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
];

const BS_MONTHS = [
  'Baishakh',
  'Jestha',
  'Asar',
  'Shrawan',
  'Bhadra',
  'Ashwin',
  'Kartik',
  'Mangsir',
  'Poush',
  'Magh',
  'Falgun',
  'Chaitra',
];

function parts(iso: string) {
  const [y, m, d] = iso.split('-').map(Number);
  return { y: y ?? 0, month: MONTHS[(m ?? 1) - 1] ?? '', d: d ?? 0 };
}

export function formatDateLong(iso: string, withBs = false): string {
  const { y, month, d } = parts(iso);
  const ad = `${month} ${d}, ${y}`;
  return withBs ? `${ad} (${formatBs(iso)})` : ad;
}

/** "Ashwin 28, 2082" */
export function formatBsLong(iso: string): string {
  const { year, month, day } = adToBs(iso);
  return `${BS_MONTHS[month - 1] ?? ''} ${day}, ${year}`;
}

/** A proforma date in the style chosen in Settings. */
export function formatDate(iso: string, style: DateStyle): string {
  if (style === 'bs') return formatBsLong(iso);
  return formatDateLong(iso, style === 'both');
}

/** "2082-06-28" in BS style, "Sep 21, 2025" otherwise. */
const formatPeriodDate = (iso: string, style: DateStyle) =>
  style === 'bs' ? formatBs(iso).replace(/ BS$/, '') : formatDateShort(iso);

export function formatDateShort(iso: string): string {
  const { y, month, d } = parts(iso);
  return `${month.slice(0, 3)} ${d}, ${y}`;
}

/** Line under an item's description: service period and reference, either optional. */
export function periodText(from: string | null, to: string | null, reference: string | null, style: DateStyle = 'ad'): string {
  const until = style === 'bs' ? ' to ' : ' - ';
  const period = from ? `(From ${formatPeriodDate(from, style)}${to ? `${until}${formatPeriodDate(to, style)}` : ''})` : '';
  return [period, reference ?? ''].filter(Boolean).join(' - ');
}

/** ISO date plus whole days. */
export function addDays(iso: string, days: number): string {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

/** Whole days from one ISO date to another (negative if `to` is earlier). */
export function daysBetween(from: string, to: string): number {
  return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000);
}
