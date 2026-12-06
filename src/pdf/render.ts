// Pure PDF renderer for a DocumentSnapshot (the CDMS-Evaluer sample layout, A4, equal margins). Runs in the browser (public/pdf.js)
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
  type PDFImage,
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
  images?: Partial<Record<ImageName, ImageFile>>;
}

export type ImageName = 'logo' | 'signature' | 'stamp' | 'paymentQr';
export interface ImageFile {
  bytes: Uint8Array;
  kind: 'png' | 'jpg';
}

const A4 = { w: 595.28, h: 841.89 };
const M = { left: 50, right: 50, top: 40, bottom: 50 };
const BLACK = rgb(0, 0, 0);
const TITLE_GREY = rgb(0x7f / 255, 0x7f / 255, 0x7f / 255);
const RULE_GREY = rgb(0xa6 / 255, 0xa6 / 255, 0xa6 / 255);
const CELL_GREY = rgb(0x88 / 255, 0x88 / 255, 0x88 / 255);
const LINK_BLUE = rgb(0x11 / 255, 0x55 / 255, 0xcc / 255);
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

/** Symbols people type as separators that the embedded Arimo subset (and WinAnsi) lack, as the bullet it has. */
const printable = (str: string) => str.replace(/[●⬤◉○◦∙·]/g, '•');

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
    page.drawText(printable(str), { x, y: A4.h - top - size, font, size, color });
  const textRight = (str: string, xr: number, top: number, font: PDFFont, size: number, color = BLACK) =>
    text(str, xr - font.widthOfTextAtSize(printable(str), size), top, font, size, color);
  const textCenter = (str: string, xc: number, top: number, font: PDFFont, size: number) =>
    text(str, xc - font.widthOfTextAtSize(printable(str), size) / 2, top, font, size);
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
  const link = (url: string, x: number, top: number, w: number, h: number) => {
    const annot = doc.context.obj({
      Type: 'Annot',
      Subtype: 'Link',
      Rect: [x, A4.h - top - h, x + w, A4.h - top],
      Border: [0, 0, 0],
      A: { Type: 'Action', S: 'URI', URI: PDFString.of(url) },
    });
    page.node.addAnnot(doc.context.register(annot));
  };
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
  const images = opts.images ?? {};
  const embed = async (file: ImageFile | undefined) =>
    file ? (file.kind === 'png' ? doc.embedPng(file.bytes) : doc.embedJpg(file.bytes)) : undefined;
  const [logo, signature, stamp, paymentQr] = await Promise.all(
    [images.logo, images.signature, images.stamp, images.paymentQr].map(embed),
  );
  /** Draws an image inside a box (keeping its proportions); returns the drawn width. */
  const image = (img: PDFImage, x: number, top: number, maxW: number, maxH: number, centre = false) => {
    const scale = Math.min(maxW / img.width, maxH / img.height);
    const w = img.width * scale;
    const h = img.height * scale;
    const dx = centre ? (maxW - w) / 2 : 0;
    page.drawImage(img, { x: x + dx, y: A4.h - top - (maxH + h) / 2, width: w, height: h });
    return w;
  };
  if (logo) image(logo, M.left + 5, M.top, 85, 85);
  const headerCx = M.left + 100 + (contentW - 100) / 2;
  textCenter(s.seller.name.toUpperCase(), headerCx, 55, f.b, 12);
  textCenter(`REGISTRATION NO: ${s.seller.registrationNo}`, headerCx, 76, f.b, 6.5);
  let hy = 90;
  if (s.seller.panVat) {
    textCenter(`PAN/VAT NO: ${s.seller.panVat}`, headerCx, hy, f.b, 6.5);
    hy += 14;
  }
  textCenter(s.seller.contactLine.toUpperCase(), headerCx, hy, f.b, 6.5);
  textRight(s.title, right, 140, f.b, 20, TITLE_GREY);

  // To: block.
  y = 172;
  text('To:', M.left + 5, y, f.b, 9.5);
  y += 13;
  for (const line of [s.client.name, ...s.client.addressLines]) {
    text(line, M.left + 5, y, f.b, 9.5);
    y += 13;
  }

  // Number, dates and the customer's PAN: two columns, one row each.
  y += 12;
  const labelW = 120;
  for (const d of s.details) {
    rect(M.left, y, labelW, 16, undefined, CELL_GREY, 0.5);
    rect(M.left + labelW, y, contentW - labelW, 16, undefined, CELL_GREY, 0.5);
    text(d.label, M.left + 5, y + 4, f.b, 9);
    text(d.value, M.left + labelW + 5, y + 4, f.r, 9);
    y += 16;
  }
  y += 14;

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
    const metaLines = it.meta ? wrap(it.meta, f.r, SIZE, descW - 6) : [];
    const h = Math.max(30, (descLines.length + metaLines.length) * LH + 10);
    if (need(h)) tableHeader();
    for (const [x, w] of colSpans) rect(x, y, w, h, undefined, x === xDesc ? CELL_GREY : BLACK, 0.5);
    let ly = y + 5;
    for (const l of descLines) {
      text(l, xDesc + 3, ly, f.r, SIZE);
      ly += LH;
    }
    const linkText = it.link ? it.meta?.split(' - ').pop() : undefined;
    metaLines.forEach((l, i) => {
      const isLast = i === metaLines.length - 1;
      if (it.link && linkText && isLast && l.endsWith(linkText)) {
        const before = l.slice(0, l.length - linkText.length);
        text(before, xDesc + 3, ly, f.r, SIZE);
        const x = xDesc + 3 + f.r.widthOfTextAtSize(before, SIZE);
        const w = f.r.widthOfTextAtSize(linkText, SIZE);
        text(linkText, x, ly, f.r, SIZE, LINK_BLUE);
        const base = A4.h - ly - SIZE - 1;
        page.drawLine({ start: { x, y: base }, end: { x: x + w, y: base }, thickness: 0.5, color: LINK_BLUE });
        link(it.link, x, ly, w, SIZE + 2);
      } else text(l, xDesc + 3, ly, f.r, SIZE);
      ly += LH;
    });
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

  // Signature and stamp beside "Authorized By:", or room to sign by hand.
  need(110);
  text('Authorized By:', M.left, y, f.bi, 9.5);
  if (signature || stamp) {
    let x = M.left + f.bi.widthOfTextAtSize('Authorized By:', 9.5) + 12;
    const top = y - 20;
    if (signature) x += image(signature, x, top, 120, 60) + 10;
    if (stamp) image(stamp, x, top, 64, 64);
    y += 54;
  } else {
    y += 26;
    text('Sign:', M.left, y, f.r, 9.5);
    y += 24;
    text('Stamp:', M.left, y, f.r, 9.5);
    y += 36;
  }
  page.drawLine({ start: { x: M.left + 3, y: A4.h - y }, end: { x: right - 3, y: A4.h - y }, thickness: 1, color: RULE_GREY });
  y += 24;

  // Note, then the bank details in a box, with the payment QR on the right when there is one.
  const noteLines = wrap(s.note, f.i, 9.5, contentW);
  const boxH = paymentQr ? 130 : 76;
  need(13 * noteLines.length + 50 + boxH);
  text('*Note:', M.left, y, f.bi, 9.5);
  y += 13;
  for (const l of noteLines) {
    text(l, M.left, y, f.i, 9.5);
    y += 13;
  }
  y += 12;
  const ask = paymentQr
    ? 'Please deposit the funds to the following bank account or Pay via Merchant QR:'
    : 'Please deposit the funds to the following bank account:';
  text(ask, M.left, y, f.b, 9.5);
  y += 20;
  const half = paymentQr ? contentW / 2 : contentW;
  rect(M.left, y, contentW, boxH, undefined, BLACK, 0.75);
  if (paymentQr) {
    page.drawLine({ start: { x: M.left + half, y: A4.h - y }, end: { x: M.left + half, y: A4.h - y - boxH }, thickness: 0.75 });
    image(paymentQr, M.left + half + 10, y + 10, half - 20, boxH - 20, true);
  }
  const bank = s.seller.bank;
  const rows: [string, string][] = [
    ['Bank Name: ', bank.name],
    ['Branch: ', bank.branch],
    ['A/C Name: ', bank.holder],
    ['A/C Number: ', bank.account],
  ];
  let by = y + boxH / 2 - (rows.length * 14) / 2;
  for (const [k, v] of rows) {
    text(k, M.left + 10, by, f.r, 9.5);
    text(v, M.left + 10 + f.r.widthOfTextAtSize(k, 9.5), by, f.b, 9.5);
    by += 14;
  }
  y += boxH;

  return doc.save({ useObjectStreams: false });
}
