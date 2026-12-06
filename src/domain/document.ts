// What a proforma prints: built from the invoice, its items and the seller/client snapshots frozen at issue.
// The same DocumentSnapshot feeds the PDF renderer (browser) and the HTML view, so both always agree.
import type { DateStyle } from '../db/schema.ts';
import { formatDate, periodText } from './format.ts';
import { computeTotals, formatPaisa, formatPercent, formatQty, type VatMode } from './money.ts';
import { amountInWords } from './words.ts';

/** Seller details as stored in invoices.seller_snapshot_json at issue. */
export interface SellerSnapshot {
  name: string;
  registrationNo: string;
  panVat: string | null;
  addressLine: string;
  email: string;
  phone: string | null;
  website: string | null;
  bankName: string;
  bankBranch: string;
  bankAccountHolder: string;
  bankAccountNumber: string;
  brandColor: string;
  indianGrouping: boolean;
  dateStyle?: DateStyle;
  /** Snapshots frozen before `dateStyle` existed: true printed AD with BS in brackets. */
  showBsDate?: boolean;
}

export const dateStyleOf = (s: Pick<SellerSnapshot, 'dateStyle' | 'showBsDate'>): DateStyle =>
  s.dateStyle ?? (s.showBsDate ? 'both' : 'ad');

/** Client details as stored in invoices.client_snapshot_json at issue. */
export interface ClientSnapshot {
  name: string;
  address: string;
  panVat: string | null;
}

export interface DocumentInvoice {
  number: string | null;
  invoiceDate: string | null;
  dueDate: string | null;
  issuedAt: string | null;
  vatMode: VatMode;
  vatBps: number;
  vatNotApplicable: boolean;
  discountInputPaisa: number;
  noteText: string;
}

export interface DocumentItem {
  description: string;
  periodFrom: string | null;
  periodTo: string | null;
  reference: string | null;
  taxable: boolean;
  rateInputPaisa: number;
  qtyMilli: number;
}

export interface DocumentSnapshot {
  title: 'PROFORMA INVOICE';
  draft: boolean;
  number: string;
  invoiceDate: string;
  dueDate?: string;
  /** PDF creation date: issued_at, so re-rendering gives the same bytes. */
  createdAt: string;
  seller: {
    name: string;
    registrationNo: string;
    panVat?: string;
    addressLine: string;
    /** The header's third line: the address, with the company email unless the address already has it. */
    contactLine: string;
    bank: { name: string; branch: string; holder: string; account: string };
    brandColor: string;
  };
  client: { name: string; addressLines: string[]; pan?: string };
  /** The table under "To:": number, dates and the customer's PAN. */
  details: { label: string; value: string }[];
  /** `link` is the item's reference as a URL, when it looks like a web address. */
  items: { description: string; meta?: string; link?: string; rate: string; qty: string; amount: string }[];
  totals: { label: string; value: string; bold: boolean }[];
  inWords: string;
  note: string;
  /** Where the browser fetches the images from, when set in Settings (not part of the frozen snapshot). */
  logoUrl?: string;
  signatureUrl?: string;
  stampUrl?: string;
  paymentQrUrl?: string;
}

/** Written into the PDF's info dictionary as a plain string, so the server can check an upload names its proforma. */
export const pdfMarker = (number: string) => `/FeatherNumber (${number})`;

export function buildDocument(p: {
  invoice: DocumentInvoice;
  items: DocumentItem[];
  seller: SellerSnapshot;
  client: ClientSnapshot;
  /** Used as the date of a draft preview. */
  today: string;
}): DocumentSnapshot {
  const { invoice: inv, seller } = p;
  const money = (paisa: number) => formatPaisa(paisa, seller.indianGrouping);
  const t = computeTotals({
    mode: inv.vatMode,
    vatBps: inv.vatBps,
    vatNotApplicable: inv.vatNotApplicable,
    discountPaisa: inv.discountInputPaisa,
    lines: p.items.map((i) => ({ ratePaisa: i.rateInputPaisa, qtyMilli: i.qtyMilli, taxable: i.taxable })),
  });
  const totals = [
    { label: 'Sub-Total', value: money(t.subtotal), bold: true },
    ...(t.discount ? [{ label: 'Discount', value: money(t.discount), bold: false }] : []),
    { label: 'Taxable Amt.', value: money(t.taxable), bold: true },
    { label: inv.vatNotApplicable ? 'VAT (N/A)' : `VAT (${formatPercent(inv.vatBps)}%)`, value: money(t.vat), bold: false },
    { label: 'TOTAL', value: money(t.total), bold: true },
  ];
  const date = inv.invoiceDate ?? p.today;
  const style = dateStyleOf(seller);
  const invoiceDate = formatDate(date, style);
  const dueDate = inv.dueDate ? formatDate(inv.dueDate, style) : undefined;
  const number = inv.number ?? 'DRAFT';
  const email = seller.email.trim();
  const contactLine =
    email && !seller.addressLine.toLowerCase().includes(email.toLowerCase())
      ? `${seller.addressLine} • E-mail: ${email}`
      : seller.addressLine;
  return {
    title: 'PROFORMA INVOICE',
    draft: !inv.number,
    number,
    invoiceDate,
    dueDate,
    createdAt: inv.issuedAt ?? `${date}T00:00:00.000Z`,
    seller: {
      name: seller.name,
      registrationNo: seller.registrationNo,
      panVat: seller.panVat ?? undefined,
      addressLine: seller.addressLine,
      contactLine,
      bank: {
        name: seller.bankName,
        branch: seller.bankBranch,
        holder: seller.bankAccountHolder,
        account: seller.bankAccountNumber,
      },
      brandColor: seller.brandColor,
    },
    client: {
      name: p.client.name,
      addressLines: p.client.address.split('\n').filter((l) => l.trim()),
      pan: p.client.panVat ?? undefined,
    },
    details: [
      { label: 'INVOICE NO.', value: number },
      { label: 'INVOICE DATE', value: invoiceDate },
      ...(dueDate ? [{ label: 'DUE DATE', value: dueDate }] : []),
      ...(p.client.panVat ? [{ label: 'CUSTOMER PAN', value: p.client.panVat }] : []),
    ],
    items: p.items.map((item, i) => ({
      description: item.description,
      meta: periodText(item.periodFrom, item.periodTo, item.reference, style) || undefined,
      link: webLink(item.reference),
      rate: money(t.lines[i]?.ratePaisa ?? 0),
      qty: formatQty(item.qtyMilli),
      amount: money(t.lines[i]?.amountPaisa ?? 0),
    })),
    totals,
    inWords: `${amountInWords(t.total)}.`,
    note: inv.noteText,
  };
}

/** "www.x.com" or "https://x.com/a" as an https URL; anything else (an order number, say) is not a link. */
export function webLink(reference: string | null): string | undefined {
  const r = reference?.trim() ?? '';
  if (/^https?:\/\/\S+$/i.test(r)) return r;
  if (/^(www\.)?[a-z0-9-]+(\.[a-z0-9-]+)+(\/\S*)?$/i.test(r)) return `https://${r}`;
  return undefined;
}
