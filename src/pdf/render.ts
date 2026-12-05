// Pure PDF renderer for a DocumentSnapshot (the Hotel Niwas sample layout, A4). Runs in the browser (public/pdf.js)
// and in tests. The output is deterministic: the creation date comes from the snapshot, nothing is random.
import fontkit from '@pdf-lib/fontkit';
import {
  degrees,
  PDFDict,
  PDFDocument,
  PDFName,
  PDFString,
  rgb,
  StandardFonts,
  type PDFFont,
  type PDFPage,
  type RGB,
} from 'pdf-lib';
import type { DocumentSnapshot } from '../domain/document.ts';

export interface FontFiles {
  regular: Uint8Array;
  bold: Uint8Array;
  italic: Uint8Array;
  boldItalic: Uint8Array;
}

export interface RenderOptions {
  /** "embedded" = Arimo (metrically identical to Arial, as in the sample); "standard" = built-in Helvetica. */
  fontMode: 'embedded' | 'standard';
  fonts?: FontFiles;
  logo?: { bytes: Uint8Array; kind: 'png' | 'jpg' };
}

const A4 = { w: 595.28, h: 841.89 };
const M = { left: 50, right: 50, top: 40, bottom: 50 };
const BLACK = rgb(0, 0, 0);
const TITLE_GREY = rgb(0x7f / 255, 0x7f / 255, 0x7f / 255);
const RULE_GREY = rgb(0xa6 / 255, 0xa6 / 255, 0xa6 / 255);
const CELL_GREY = rgb(0x88 / 255, 0x88 / 255, 0x88 / 255);
const SIZE = 8.5;
const LH = 11;

interface Fonts {
  r: PDFFont;
  b: PDFFont;
  i: PDFFont;
  bi: PDFFont;
}

function hex(color: string): RGB {
  const n = parseInt(color.replace('#', ''), 16);
  return rgb(((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255);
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
  if (!opts.fonts) throw new Error('Embedded mode needs the font files.');
  doc.registerFontkit(fontkit);
  const f = opts.fonts;
  const [r, b, i, bi] = await Promise.all(
    [f.regular, f.bold, f.italic, f.boldItalic].map((bytes) => doc.embedFont(bytes, { subset: true })),
  );
  if (!r || !b || !i || !bi) throw new Error('Font embedding failed.');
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

export async function renderProforma(s: DocumentSnapshot, opts: RenderOptions): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  const created = new Date(s.createdAt);
  doc.setTitle(`Proforma Invoice ${s.number}`);
  doc.setProducer('Feather CRM');
  doc.setCreator('Feather CRM');
  doc.setCreationDate(created);
  doc.setModificationDate(created);
  if (!s.draft) {
    const info = doc.context.lookup(doc.context.trailerInfo.Info, PDFDict);
    info.set(PDFName.of('FeatherNumber'), PDFString.of(s.number)); // plain string: the server checks for it
  }

  const f = await loadFonts(doc, opts);
  const brand = hex(s.seller.brandColor);
  const right = A4.w - M.right;
  const contentW = right - M.left;

  let page: PDFPage = doc.addPage([A4.w, A4.h]);
  let y = 0; // measured from the top of the page
  const text = (str: string, x: number, top: number, font: PDFFont, size: number, color = BLACK) =>
    page.drawText(str, { x, y: A4.h - top - size, font, size, color });
  const textRight = (str: string, xr: number, top: number, font: PDFFont, size: number, color = BLACK) =>
    text(str, xr - font.widthOfTextAtSize(str, size), top, font, size, color);
  const textCenter = (str: string, xc: number, top: number, font: PDFFont, size: number) =>
    text(str, xc - font.widthOfTextAtSize(str, size) / 2, top, font, size);
  const rect = (x: number, top: number, w: number, h: number, fill?: RGB, border: RGB | null = BLACK, bw = 0.75) =>
    page.drawRectangle({
      x,
      y: A4.h - top - h,
      width: w,
      height: h,
      color: fill,
      borderColor: border ?? undefined,
      borderWidth: border ? bw : 0,
    });
  const watermark = () => {
    if (!s.draft) return;
    page.drawText('DRAFT – NOT ISSUED', {
      x: 110,
      y: 260,
      size: 54,
      font: f.b,
      color: TITLE_GREY,
      opacity: 0.18,
      rotate: degrees(35),
    });
  };
  /** Start a new page when the next block would not fit. Returns true if it did. */
  const need = (h: number) => {
    if (y + h <= A4.h - M.bottom) return false;
    page = doc.addPage([A4.w, A4.h]);
    watermark();
    y = M.top;
    return true;
  };
  watermark();

  // Header: logo left, company block centred in the remaining space.
  if (opts.logo) {
    const img = opts.logo.kind === 'png' ? await doc.embedPng(opts.logo.bytes) : await doc.embedJpg(opts.logo.bytes);
    const scale = Math.min(85 / img.width, 85 / img.height);
    page.drawImage(img, { x: M.left + 5, y: A4.h - M.top - 85, width: img.width * scale, height: img.height * scale });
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
  textRight(s.title, right, 175, f.b, 20, TITLE_GREY);

  // To: block.
  y = 210;
  text('To:', M.left + 5, y, f.b, 9.5);
  y += 13;
  for (const line of [s.client.name, ...s.client.addressLines, ...(s.client.pan ? [`PAN: ${s.client.pan}`] : [])]) {
    text(line, M.left + 5, y, f.b, 9.5);
    y += 13;
  }

  // Number and dates.
  y += 10;
  const metaCols = [
    { label: 'INVOICE NO.', value: s.number },
    { label: 'INVOICE DATE', value: s.invoiceDate },
    ...(s.dueDate ? [{ label: 'DUE DATE', value: s.dueDate }] : []),
  ];
  const metaW = Math.max(120, ...metaCols.map((c) => f.r.widthOfTextAtSize(c.value, SIZE) + 12));
  metaCols.forEach((c, idx) => {
    const x = M.left + idx * metaW;
    rect(x, y, metaW, 30, undefined, CELL_GREY, 0.5);
    page.drawLine({ start: { x, y: A4.h - y - 15 }, end: { x: x + metaW, y: A4.h - y - 15 }, thickness: 0.5, color: CELL_GREY });
    text(c.label, x + 5, y + 3, f.b, SIZE);
    text(c.value, x + 5, y + 18, f.r, SIZE);
  });
  y += 30 + 14;

  // Line items; the header row repeats on every page.
  const cols = { sr: 38, rate: 58, qty: 26, amount: 82 };
  const descW = contentW - cols.sr - cols.rate - cols.qty - cols.amount;
  const xSr = M.left;
  const xDesc = xSr + cols.sr;
  const xRate = xDesc + descW;
  const xQty = xRate + cols.rate;
  const xAmt = xQty + cols.qty;
  const colSpans = [
    [xSr, cols.sr],
    [xDesc, descW],
    [xRate, cols.rate],
    [xQty, cols.qty],
    [xAmt, cols.amount],
  ] as const;
  const tableHeader = () => {
    const headH = 32;
    rect(M.left, y, contentW, headH, brand);
    for (const [x, w] of colSpans) rect(x, y, w, headH, undefined);
    const ty = y + headH / 2 - 4.5;
    textCenter('Sr No', xSr + cols.sr / 2, ty, f.b, SIZE);
    textCenter('DESCRIPTION', xDesc + descW / 2, ty, f.b, SIZE);
    textCenter('Rate', xRate + cols.rate / 2, ty, f.b, SIZE);
    textCenter('Qty', xQty + cols.qty / 2, ty, f.b, SIZE);
    textCenter('AMOUNT (NPR)', xAmt + cols.amount / 2, ty, f.b, SIZE);
    y += headH;
  };
  tableHeader();
  s.items.forEach((it, idx) => {
    const descLines = wrap(it.description, f.r, SIZE, descW - 6);
    const metaLines = it.meta ? wrap(it.meta, f.i, SIZE, descW - 6) : [];
    const h = Math.max(30, (descLines.length + metaLines.length) * LH + 10);
    if (need(h)) tableHeader();
    for (const [x, w] of colSpans) rect(x, y, w, h, undefined, x === xDesc ? CELL_GREY : BLACK, 0.5);
    let ly = y + 5;
    for (const l of descLines) {
      text(l, xDesc + 3, ly, f.r, SIZE);
      ly += LH;
    }
    for (const l of metaLines) {
      text(l, xDesc + 3, ly, f.i, SIZE);
      ly += LH;
    }
    const mid = y + h / 2 - SIZE / 2;
    textCenter(String(idx + 1), xSr + cols.sr / 2, mid, f.r, SIZE);
    textRight(it.rate, xRate + cols.rate - 3, mid, f.r, SIZE);
    textCenter(it.qty, xQty + cols.qty / 2, mid, f.r, SIZE);
    textRight(it.amount, xAmt + cols.amount - 3, mid, f.r, SIZE);
    y += h;
  });

  // Totals with "In Words" on the left.
  const rowH = 19;
  const blockH = rowH * s.totals.length;
  need(blockH);
  rect(M.left, y, contentW, blockH, undefined);
  const words = wrap(s.inWords, f.r, SIZE, xRate - M.left - 60);
  const wy = y + blockH / 2 - (words.length * LH) / 2;
  text('In Words:', M.left + 3, wy, f.b, SIZE);
  const wordsX = M.left + 3 + f.b.widthOfTextAtSize('In Words: ', SIZE);
  words.forEach((l, i) => text(l, wordsX, wy + i * LH, f.r, SIZE));
  s.totals.forEach((t, i) => {
    const ty = y + i * rowH;
    rect(xRate, ty, cols.rate + cols.qty, rowH, undefined, BLACK, 0.5);
    rect(xAmt, ty, cols.amount, rowH, undefined, BLACK, 0.5);
    text(t.label, xRate + 3, ty + 5, t.bold ? f.b : f.r, SIZE);
    textRight(t.value, xAmt + cols.amount - 3, ty + 5, t.label === 'TOTAL' ? f.b : f.r, SIZE);
  });
  y += blockH + 30;

  // Signature area.
  need(110);
  text('Authorized By:', M.left, y, f.bi, 9.5);
  y += 26;
  text('Sign:', M.left, y, f.r, 9.5);
  y += 24;
  text('Stamp:', M.left, y, f.r, 9.5);
  y += 36;
  page.drawLine({ start: { x: M.left + 3, y: A4.h - y }, end: { x: right - 3, y: A4.h - y }, thickness: 1, color: RULE_GREY });
  y += 24;

  // Note and bank details.
  const noteLines = wrap(s.note, f.i, 9.5, contentW);
  need(13 * noteLines.length + 90);
  text('*Note:', M.left, y, f.bi, 9.5);
  y += 13;
  for (const l of noteLines) {
    text(l, M.left, y, f.i, 9.5);
    y += 13;
  }
  y += 12;
  text('Please deposit the funds to the following bank account:', M.left, y, f.b, 9.5);
  y += 24;
  const kv = (pairs: [string, string][]) => {
    let x = M.left;
    for (const [k, v] of pairs) {
      text(k, x, y, f.r, 9.5);
      x += f.r.widthOfTextAtSize(k, 9.5);
      text(v, x, y, f.b, 9.5);
      x += f.b.widthOfTextAtSize(v, 9.5) + 4;
    }
    y += 13;
  };
  const bank = s.seller.bank;
  kv([
    ['Bank Name: ', bank.name],
    ['Branch: ', bank.branch],
  ]);
  kv([['Account Holder Name: ', bank.holder]]);
  kv([['Account Number: ', bank.account]]);

  return doc.save({ useObjectStreams: false });
}
