// Spike: render the Hotel Niwas sample layout with pdf-lib.
// Two font modes: "standard" (built-in Helvetica, nothing embedded) and "embedded" (Arimo via fontkit, subset).
import { PDFDocument, StandardFonts, rgb, type PDFFont, type PDFPage, type RGB } from 'pdf-lib';
import fontkit from '@pdf-lib/fontkit';

export type FontMode = 'standard' | 'embedded';

export interface FontFiles {
  regular: Uint8Array;
  bold: Uint8Array;
  italic: Uint8Array;
  boldItalic: Uint8Array;
}

export interface Snapshot {
  seller: {
    name: string;
    registrationNo: string;
    panVat?: string;
    addressLine: string;
    bank: { name: string; branch: string; holder: string; account: string };
    brandColor: string;
    note: string;
  };
  client: { name: string; addressLines: string[]; pan?: string };
  number: string;
  invoiceDate: string; // "October 14, 2025"
  dueDate?: string;
  items: { description: string; meta?: string; rate: string; qty: string; amount: string }[];
  totals: { label: string; value: string; bold: boolean }[];
  inWords: string;
}

export interface RenderOptions {
  fontMode: FontMode;
  fonts?: FontFiles;
  logo?: { bytes: Uint8Array; kind: 'png' | 'jpg' };
  fixedDate?: Date;
}

const A4 = { w: 595.28, h: 841.89 };
const M = { left: 50, right: 50 };
const BLACK = rgb(0, 0, 0);
const TITLE_GREY = rgb(0x7f / 255, 0x7f / 255, 0x7f / 255);
const RULE_GREY = rgb(0xa6 / 255, 0xa6 / 255, 0xa6 / 255);
const CELL_GREY = rgb(0x88 / 255, 0x88 / 255, 0x88 / 255);

function hex(color: string): RGB {
  const n = parseInt(color.replace('#', ''), 16);
  return rgb(((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255);
}

interface Fonts {
  r: PDFFont;
  b: PDFFont;
  i: PDFFont;
  bi: PDFFont;
}

async function loadFonts(doc: PDFDocument, opts: RenderOptions): Promise<Fonts> {
  if (opts.fontMode === 'standard') {
    const [r, b, i, bi] = await Promise.all([
      doc.embedFont(StandardFonts.Helvetica),
      doc.embedFont(StandardFonts.HelveticaBold),
      doc.embedFont(StandardFonts.HelveticaOblique),
      doc.embedFont(StandardFonts.HelveticaBoldOblique),
    ]);
    return { r, b, i, bi };
  }
  if (!opts.fonts) throw new Error('embedded mode needs font files');
  doc.registerFontkit(fontkit);
  const f = opts.fonts;
  const [r, b, i, bi] = await Promise.all([
    doc.embedFont(f.regular, { subset: true }),
    doc.embedFont(f.bold, { subset: true }),
    doc.embedFont(f.italic, { subset: true }),
    doc.embedFont(f.boldItalic, { subset: true }),
  ]);
  return { r, b, i, bi };
}

function wrap(text: string, font: PDFFont, size: number, width: number): string[] {
  const out: string[] = [];
  for (const para of text.split('\n')) {
    let line = '';
    for (const word of para.split(' ')) {
      const next = line ? `${line} ${word}` : word;
      if (line && font.widthOfTextAtSize(next, size) > width) {
        out.push(line);
        line = word;
      } else line = next;
    }
    out.push(line);
  }
  return out;
}

export async function renderProforma(s: Snapshot, opts: RenderOptions): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  doc.setTitle(`Proforma Invoice ${s.number}`);
  doc.setProducer('feather-crm');
  doc.setCreator('feather-crm');
  if (opts.fixedDate) {
    doc.setCreationDate(opts.fixedDate);
    doc.setModificationDate(opts.fixedDate);
  }
  const f = await loadFonts(doc, opts);
  const page = doc.addPage([A4.w, A4.h]);
  const brand = hex(s.seller.brandColor);
  const right = A4.w - M.right;
  const contentW = right - M.left;
  // y is measured from the top of the page.
  const text = (p: PDFPage, str: string, x: number, y: number, font: PDFFont, size: number, color = BLACK) =>
    p.drawText(str, { x, y: A4.h - y - size, font, size, color });
  const textRight = (str: string, xr: number, y: number, font: PDFFont, size: number, color = BLACK) =>
    text(page, str, xr - font.widthOfTextAtSize(str, size), y, font, size, color);
  const textCenter = (str: string, xc: number, y: number, font: PDFFont, size: number) =>
    text(page, str, xc - font.widthOfTextAtSize(str, size) / 2, y, font, size);
  const rect = (x: number, y: number, w: number, h: number, fill?: RGB, border: RGB | null = BLACK, bw = 0.75) =>
    page.drawRectangle({
      x,
      y: A4.h - y - h,
      width: w,
      height: h,
      color: fill,
      borderColor: border ?? undefined,
      borderWidth: border ? bw : 0,
    });

  // Header: logo left, company block centred in the remaining space.
  if (opts.logo) {
    const img = opts.logo.kind === 'png' ? await doc.embedPng(opts.logo.bytes) : await doc.embedJpg(opts.logo.bytes);
    page.drawImage(img, { x: M.left + 5, y: A4.h - 40 - 85, width: 85, height: 85 });
  }
  const headerCx = M.left + 100 + (contentW - 100) / 2;
  textCenter(s.seller.name.toUpperCase(), headerCx, 55, f.b, 12);
  textCenter(`REGISTRATION NO: ${s.seller.registrationNo}`, headerCx, 76, f.b, 6.5);
  let hy = 90;
  if (s.seller.panVat) {
    textCenter(`PAN/VAT NO: ${s.seller.panVat}`, headerCx, hy, f.b, 6.5);
    hy += 14;
  }
  textCenter(s.seller.addressLine.toUpperCase(), headerCx, hy, f.b, 6.5);

  // Title.
  textRight('PROFORMA INVOICE', right, 175, f.b, 20, TITLE_GREY);

  // To: block.
  let y = 210;
  text(page, 'To:', M.left + 5, y, f.b, 9.5);
  y += 13;
  for (const line of [s.client.name, ...s.client.addressLines, ...(s.client.pan ? [`PAN: ${s.client.pan}`] : [])]) {
    text(page, line, M.left + 5, y, f.b, 9.5);
    y += 13;
  }

  // Invoice meta table.
  y += 10;
  const metaCols = [
    { label: 'INVOICE NO.', value: s.number },
    { label: 'INVOICE DATE', value: s.invoiceDate },
    ...(s.dueDate ? [{ label: 'DUE DATE', value: s.dueDate }] : []),
  ];
  const metaW = 120;
  rect(M.left, y, contentW, 30, undefined, CELL_GREY, 0.5);
  metaCols.forEach((c, idx) => {
    const x = M.left + idx * metaW;
    rect(x, y, metaW, 30, undefined, CELL_GREY, 0.5);
    page.drawLine({ start: { x, y: A4.h - y - 15 }, end: { x: x + metaW, y: A4.h - y - 15 }, thickness: 0.5, color: CELL_GREY });
    text(page, c.label, x + 5, y + 3, f.b, 8.5);
    text(page, c.value, x + 5, y + 18, f.r, 8.5);
  });
  y += 30 + 14;

  // Line-item table.
  const cols = { sr: 38, rate: 58, qty: 26, amount: 82 };
  const descW = contentW - cols.sr - cols.rate - cols.qty - cols.amount;
  const xSr = M.left;
  const xDesc = xSr + cols.sr;
  const xRate = xDesc + descW;
  const xQty = xRate + cols.rate;
  const xAmt = xQty + cols.qty;
  const headH = 32;
  rect(M.left, y, contentW, headH, brand);
  for (const [x, w] of [[xSr, cols.sr], [xDesc, descW], [xRate, cols.rate], [xQty, cols.qty], [xAmt, cols.amount]] as const)
    rect(x, y, w, headH, undefined);
  const hy2 = y + headH / 2 - 4.5;
  textCenter('Sr No', xSr + cols.sr / 2, hy2, f.b, 8.5);
  textCenter('DESCRIPTION', xDesc + descW / 2, hy2, f.b, 8.5);
  textCenter('Rate', xRate + cols.rate / 2, hy2, f.b, 8.5);
  textCenter('Qty', xQty + cols.qty / 2, hy2, f.b, 8.5);
  textCenter('AMOUNT (NPR)', xAmt + cols.amount / 2, hy2, f.b, 8.5);
  y += headH;

  const size = 8.5;
  const lh = 11;
  s.items.forEach((it, idx) => {
    const descLines = wrap(it.description, f.r, size, descW - 6);
    const metaLines = it.meta ? wrap(it.meta, f.i, size, descW - 6) : [];
    const h = Math.max(30, (descLines.length + metaLines.length) * lh + 10);
    rect(xSr, y, contentW, h, undefined);
    for (const [x, w] of [[xSr, cols.sr], [xDesc, descW], [xRate, cols.rate], [xQty, cols.qty], [xAmt, cols.amount]] as const)
      rect(x, y, w, h, undefined, x === xDesc ? CELL_GREY : BLACK, 0.5);
    let ly = y + 5;
    for (const l of descLines) {
      text(page, l, xDesc + 3, ly, f.r, size);
      ly += lh;
    }
    for (const l of metaLines) {
      text(page, l, xDesc + 3, ly, f.i, size);
      ly += lh;
    }
    const mid = y + h / 2 - size / 2;
    textCenter(String(idx + 1), xSr + cols.sr / 2, mid, f.r, size);
    textRight(it.rate, xRate + cols.rate - 3, mid, f.r, size);
    textCenter(it.qty, xQty + cols.qty / 2, mid, f.r, size);
    textRight(it.amount, xAmt + cols.amount - 3, mid, f.r, size);
    y += h;
  });

  // Totals block with "In Words" on the left.
  const rowH = 19;
  const blockH = rowH * s.totals.length;
  rect(M.left, y, contentW, blockH, undefined);
  const wordsW = xRate - M.left;
  const words = wrap(s.inWords, f.r, size, wordsW - 60);
  const wy = y + blockH / 2 - (words.length * lh) / 2;
  text(page, 'In Words:', M.left + 3, wy, f.b, size);
  words.forEach((l, i) => text(page, l, M.left + 3 + f.b.widthOfTextAtSize('In Words: ', size), wy + i * lh, f.r, size));
  s.totals.forEach((t, i) => {
    const ty = y + i * rowH;
    rect(xRate, ty, cols.rate + cols.qty, rowH, undefined, BLACK, 0.5);
    rect(xAmt, ty, cols.amount, rowH, undefined, BLACK, 0.5);
    text(page, t.label, xRate + 3, ty + 5, t.bold ? f.b : f.r, size);
    textRight(t.value, xAmt + cols.amount - 3, ty + 5, t.label === 'TOTAL' ? f.b : f.r, size);
  });
  y += blockH + 30;

  // Signature area.
  text(page, 'Authorized By:', M.left, y, f.bi, 9.5);
  y += 26;
  text(page, 'Sign:', M.left, y, f.r, 9.5);
  y += 24;
  text(page, 'Stamp:', M.left, y, f.r, 9.5);
  y += 36;
  page.drawLine({ start: { x: M.left + 3, y: A4.h - y }, end: { x: right - 3, y: A4.h - y }, thickness: 1, color: RULE_GREY });
  y += 24;

  // Note and bank details.
  text(page, '*Note:', M.left, y, f.bi, 9.5);
  y += 13;
  for (const l of wrap(s.seller.note, f.i, 9.5, contentW)) {
    text(page, l, M.left, y, f.i, 9.5);
    y += 13;
  }
  y += 12;
  text(page, 'Please deposit the funds to the following bank account:', M.left, y, f.b, 9.5);
  y += 24;
  const kv = (pairs: [string, string][]) => {
    let x = M.left;
    for (const [k, v] of pairs) {
      text(page, k, x, y, f.r, 9.5);
      x += f.r.widthOfTextAtSize(k, 9.5);
      text(page, v, x, y, f.b, 9.5);
      x += f.b.widthOfTextAtSize(v, 9.5) + 4;
    }
    y += 13;
  };
  const bank = s.seller.bank;
  kv([['Bank Name: ', bank.name], ['Branch: ', bank.branch]]);
  kv([['Account Holder Name: ', bank.holder]]);
  kv([['Account Number: ', bank.account]]);

  return doc.save({ useObjectStreams: false });
}

export const hotelNiwas: Snapshot = {
  seller: {
    name: 'Dream Mero Pvt. Ltd.',
    registrationNo: '271937/078/079',
    addressLine: '33700 • Pokhara - 28 • Kaski • Nepal • E-mail: info@merodream.com',
    bank: { name: 'NABIL Bank Ltd', branch: 'SABHAGRIHA POKHARA', holder: 'DREAM MERO PVT LTD', account: '01201017504279' },
    brandColor: '#B57EDC',
    note: 'This is a proforma invoice only. Tax invoice will be provided later once the transaction is successful.',
  },
  client: { name: 'Hotel Niwas Pvt. Ltd.', addressLines: ['Barahipath, Pokhara-06'] },
  number: 'PI-2082-83-0001',
  invoiceDate: 'October 14, 2025',
  items: [
    {
      description: 'DevOps, Domain Hosting, Business Emails and Web Maintenance Costs',
      meta: '(From Sep 21, 2025 – Sep 20, 2026) - www.hotelniwas.com',
      rate: '15,044.25',
      qty: '1',
      amount: '15,044.25',
    },
  ],
  totals: [
    { label: 'Sub-Total', value: '15,044.25', bold: true },
    { label: 'Taxable Amt.', value: '15,044.25', bold: true },
    { label: 'VAT (13%)', value: '1,955.75', bold: false },
    { label: 'TOTAL', value: '17,000.00', bold: true },
  ],
  inWords: 'Seventeen thousand rupees only.',
};
