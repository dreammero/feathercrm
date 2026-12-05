// Dates as printed on the proforma: "October 14, 2025", periods "(From Sep 21, 2025 - Sep 20, 2026)".
// Month names are spelled here (not Intl) so the server, the browser and the tests print the same text.
import { formatBs } from './fy.ts';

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

function parts(iso: string) {
  const [y, m, d] = iso.split('-').map(Number);
  return { y: y ?? 0, month: MONTHS[(m ?? 1) - 1] ?? '', d: d ?? 0 };
}

export function formatDateLong(iso: string, withBs = false): string {
  const { y, month, d } = parts(iso);
  const ad = `${month} ${d}, ${y}`;
  return withBs ? `${ad} (${formatBs(iso)})` : ad;
}

export function formatDateShort(iso: string): string {
  const { y, month, d } = parts(iso);
  return `${month.slice(0, 3)} ${d}, ${y}`;
}

/** Italic line under an item's description: service period and reference, either optional. */
export function periodText(from: string | null, to: string | null, reference: string | null): string {
  const period = from ? `(From ${formatDateShort(from)}${to ? ` - ${formatDateShort(to)}` : ''})` : '';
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
