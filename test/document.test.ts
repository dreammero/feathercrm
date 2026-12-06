import { env } from 'cloudflare:workers';
import { describe, expect, it } from 'vitest';
import { buildDocument, pdfMarker, type ClientSnapshot, type SellerSnapshot } from '../src/domain/document.ts';
import { formatDate, formatDateLong, periodText } from '../src/domain/format.ts';
import { canTransition, INVOICE_TRANSITIONS } from '../src/domain/invoice-state.ts';
import { INVOICE_STATUSES } from '../src/db/schema.ts';
import { renderProforma } from '../src/pdf/render.ts';

export const SELLER: SellerSnapshot = {
  name: 'Dream Mero Pvt. Ltd.',
  registrationNo: '271937/078/079',
  panVat: null,
  addressLine: '33700 • Pokhara - 28 • Kaski • Nepal • E-mail: info@merodream.com',
  email: 'info@merodream.com',
  phone: null,
  website: null,
  bankName: 'NABIL Bank Ltd',
  bankBranch: 'SABHAGRIHA POKHARA',
  bankAccountHolder: 'DREAM MERO PVT LTD',
  bankAccountNumber: '01201017504279',
  brandColor: '#B57EDC',
  indianGrouping: true,
  dateStyle: 'ad',
};
export const CLIENT: ClientSnapshot = { name: 'Hotel Niwas Pvt. Ltd.', address: 'Barahipath, Pokhara-06', panVat: null };

function hotelNiwas(draft = false) {
  return buildDocument({
    invoice: {
      number: draft ? null : 'PI-2082-83-0001',
      invoiceDate: draft ? null : '2025-10-14',
      dueDate: null,
      issuedAt: draft ? null : '2025-10-14T04:00:00.000Z',
      vatMode: 'inclusive',
      vatBps: 1300,
      vatNotApplicable: false,
      discountInputPaisa: 0,
      noteText: 'This is a proforma invoice only. Tax invoice will be provided later once the transaction is successful.',
    },
    items: [
      {
        description: 'DevOps, Domain Hosting, Business Emails and Web Maintenance Costs',
        periodFrom: '2025-09-21',
        periodTo: '2026-09-20',
        reference: 'www.hotelniwas.com',
        taxable: true,
        rateInputPaisa: 1_700_000,
        qtyMilli: 1000,
      },
    ],
    seller: SELLER,
    client: CLIENT,
    today: '2025-10-14',
  });
}

describe('state machine', () => {
  it('allows exactly the transitions the database trigger allows', async () => {
    const now = '2026-12-05T00:00:00.000Z';
    await env.DB.prepare(`INSERT INTO clients (id, name, created_at, updated_at) VALUES ('sm-client', 'SM', ?, ?)`)
      .bind(now, now)
      .run();
    let n = 0;
    for (const from of INVOICE_STATUSES) {
      for (const to of INVOICE_STATUSES) {
        if (from === to) continue;
        const id = `sm-${++n}`;
        await env.DB.prepare(
          `INSERT INTO invoices (id, client_id, status, vat_bps, note_text, created_by, created_at, updated_at)
           VALUES (?, 'sm-client', ?, 1300, 'n', 'a@b.c', ?, ?)`,
        )
          .bind(id, from, now, now)
          .run();
        const ok = await env.DB.prepare(`UPDATE invoices SET status = ? WHERE id = ?`)
          .bind(to, id)
          .run()
          .then(
            () => true,
            () => false,
          );
        expect([from, to, ok]).toEqual([from, to, canTransition(from, to)]);
      }
    }
    expect(INVOICE_TRANSITIONS).toContain('paid>converted');
    expect(canTransition('paid', 'cancelled')).toBe(false);
  });
});

describe('printed document', () => {
  it('recreates the Hotel Niwas sample', () => {
    const doc = hotelNiwas();
    expect(doc.title).toBe('PROFORMA INVOICE');
    expect(doc.number).toBe('PI-2082-83-0001');
    expect(doc.invoiceDate).toBe('October 14, 2025');
    expect(doc.items).toEqual([
      {
        description: 'DevOps, Domain Hosting, Business Emails and Web Maintenance Costs',
        meta: '(From Sep 21, 2025 - Sep 20, 2026) - www.hotelniwas.com',
        link: 'https://www.hotelniwas.com',
        rate: '15,044.25',
        qty: '1',
        amount: '15,044.25',
      },
    ]);
    expect(doc.totals).toEqual([
      { label: 'Sub-Total', value: '15,044.25', bold: true },
      { label: 'Taxable Amt.', value: '15,044.25', bold: true },
      { label: 'VAT (13%)', value: '1,955.75', bold: false },
      { label: 'TOTAL', value: '17,000.00', bold: true },
    ]);
    expect(doc.inWords).toBe('Seventeen thousand rupees only.');
    expect(doc.client.addressLines).toEqual(['Barahipath, Pokhara-06']);
  });

  it('marks drafts, shows a discount row and "VAT (N/A)"', () => {
    const draft = hotelNiwas(true);
    expect(draft.draft).toBe(true);
    expect(draft.number).toBe('DRAFT');
    const na = buildDocument({
      invoice: { ...hotelNiwasInvoice(), vatNotApplicable: true, discountInputPaisa: 10_000 },
      items: [
        {
          description: 'Web',
          periodFrom: null,
          periodTo: null,
          reference: null,
          taxable: true,
          rateInputPaisa: 100_000,
          qtyMilli: 2000,
        },
      ],
      seller: { ...SELLER, dateStyle: 'both' },
      client: CLIENT,
      today: '2025-10-14',
    });
    expect(na.totals.map((t) => `${t.label}=${t.value}`)).toEqual([
      'Sub-Total=2,000.00',
      'Discount=100.00',
      'Taxable Amt.=0.00',
      'VAT (N/A)=0.00',
      'TOTAL=1,900.00',
    ]);
    expect(na.invoiceDate).toBe('October 14, 2025 (2082-06-28 BS)');
  });

  it('reads the BS-date switch of snapshots frozen before the date style existed', () => {
    const old = buildDocument({
      invoice: hotelNiwasInvoice(),
      items: [],
      seller: { ...SELLER, dateStyle: undefined, showBsDate: true },
      client: CLIENT,
      today: '2025-10-14',
    });
    expect(old.invoiceDate).toBe('October 14, 2025 (2082-06-28 BS)');
  });

  it('recreates the CDMS-Evaluer sample: number, BS date and customer PAN in a table, email in the header', () => {
    const doc = evaluer();
    expect(doc.details).toEqual([
      { label: 'INVOICE NO.', value: 'PI-2082-83-0007' },
      { label: 'INVOICE DATE', value: 'Ashwin 28, 2082' },
      { label: 'CUSTOMER PAN', value: '607249972' },
    ]);
    expect(doc.seller.contactLine).toBe('33700 • Pokhara - 28 • Kaski • Nepal • E-mail: info@merodream.com');
    expect(doc.items[0]).toMatchObject({
      description: '*Annual Recurring Charges',
      meta: '(From 2082-06-28 to 2083-06-27) - www.evaluer.tec.com.np',
      link: 'https://www.evaluer.tec.com.np',
      rate: '15,000.00',
    });
    expect(doc.totals.map((t) => t.value)).toEqual(['15,000.00', '15,000.00', '1,950.00', '16,950.00']);
    // The email is not repeated when the address line already has it, and a due date gets its own row.
    const withDue = buildDocument({
      invoice: { ...hotelNiwasInvoice(), dueDate: '2025-10-29' },
      items: [],
      seller: SELLER,
      client: CLIENT,
      today: '2025-10-14',
    });
    expect(withDue.seller.contactLine).toBe(SELLER.addressLine);
    expect(withDue.details.map((d) => d.label)).toEqual(['INVOICE NO.', 'INVOICE DATE', 'DUE DATE']);
  });

  it('formats dates and periods like the sample', () => {
    expect(formatDateLong('2025-10-14')).toBe('October 14, 2025');
    expect(periodText('2025-09-21', '2026-09-20', null)).toBe('(From Sep 21, 2025 - Sep 20, 2026)');
    expect(periodText(null, null, 'www.x.com')).toBe('www.x.com');
    expect(periodText('2025-09-21', null, null)).toBe('(From Sep 21, 2025)');
    expect(periodText('2025-10-14', null, 'www.x.com', 'bs')).toBe('(From 2082-06-28) - www.x.com');
    expect(formatDate('2025-10-14', 'bs')).toBe('Ashwin 28, 2082');
  });
});

function evaluer() {
  return buildDocument({
    invoice: { ...hotelNiwasInvoice(), number: 'PI-2082-83-0007' },
    items: [
      {
        description: '*Annual Recurring Charges',
        periodFrom: '2025-10-14',
        periodTo: '2026-10-13',
        reference: 'www.evaluer.tec.com.np',
        taxable: true,
        rateInputPaisa: 1_500_000,
        qtyMilli: 1000,
      },
    ],
    seller: { ...SELLER, addressLine: '33700 • Pokhara - 28 • Kaski • Nepal', dateStyle: 'bs' },
    client: { name: 'Technical Engineering Consultancy (P) Ltd.', address: 'Pokhara, Kaski', panVat: '607249972' },
    today: '2025-10-14',
  });
}

// A valid 1×1 PNG.
const PNG = Uint8Array.from(
  atob('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=='),
  (ch) => ch.charCodeAt(0),
);

function hotelNiwasInvoice() {
  return {
    number: 'PI-2082-83-0002',
    invoiceDate: '2025-10-14',
    dueDate: null,
    issuedAt: '2025-10-14T04:00:00.000Z',
    vatMode: 'exclusive' as const,
    vatBps: 1300,
    vatNotApplicable: false,
    discountInputPaisa: 0,
    noteText: 'Note',
  };
}

describe('PDF renderer', () => {
  it('renders a deterministic PDF that names its proforma number', async () => {
    const doc = hotelNiwas();
    const a = await renderProforma(doc, { fontMode: 'standard' });
    const b = await renderProforma(doc, { fontMode: 'standard' });
    expect(a).toEqual(b);
    const text = new TextDecoder('latin1').decode(a);
    expect(text.startsWith('%PDF-')).toBe(true);
    expect(text).toContain(pdfMarker('PI-2082-83-0001'));
  });

  it('prints the logo, signature, stamp and payment QR, and links the reference', async () => {
    const image = { bytes: PNG, kind: 'png' as const };
    const bytes = await renderProforma(evaluer(), {
      fontMode: 'standard',
      images: { logo: image, signature: image, stamp: image, paymentQr: image },
    });
    const text = new TextDecoder('latin1').decode(bytes);
    // Four images; a PNG with transparency is embedded as the picture plus its alpha mask.
    expect(text.match(/\/Subtype \/Image/g)).toHaveLength(8);
    expect(text.match(/\/SMask/g)).toHaveLength(4);
    expect(text).toContain('/URI (https://www.evaluer.tec.com.np)');
    const plain = new TextDecoder('latin1').decode(await renderProforma(evaluer(), { fontMode: 'standard' }));
    expect(plain).not.toContain('/Subtype /Image');
  });

  it('flows long proformas onto more pages', async () => {
    const doc = hotelNiwas();
    const many = {
      ...doc,
      items: Array.from({ length: 40 }, () => doc.items[0] ?? { description: '', rate: '', qty: '', amount: '' }),
    };
    const bytes = await renderProforma(many, { fontMode: 'standard' });
    const pages = new TextDecoder('latin1').decode(bytes).match(/\/Type \/Page\b/g) ?? [];
    expect(pages.length).toBeGreaterThan(1);
  });
});
