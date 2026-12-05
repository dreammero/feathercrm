import { env } from 'cloudflare:workers';
import { describe, expect, it } from 'vitest';
import { buildDocument, pdfMarker, type ClientSnapshot, type SellerSnapshot } from '../src/domain/document.ts';
import { formatDateLong, periodText } from '../src/domain/format.ts';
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
  showBsDate: false,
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
      seller: { ...SELLER, showBsDate: true },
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

  it('formats dates and periods like the sample', () => {
    expect(formatDateLong('2025-10-14')).toBe('October 14, 2025');
    expect(periodText('2025-09-21', '2026-09-20', null)).toBe('(From Sep 21, 2025 - Sep 20, 2026)');
    expect(periodText(null, null, 'www.x.com')).toBe('www.x.com');
    expect(periodText('2025-09-21', null, null)).toBe('(From Sep 21, 2025)');
  });
});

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
