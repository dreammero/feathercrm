import { env } from 'cloudflare:workers';
import { describe, expect, it } from 'vitest';
import { memoryFileStore } from '../src/adapters/memory.ts';
import { pdfMarker } from '../src/domain/document.ts';
import { renderProforma } from '../src/pdf/render.ts';
import { testApp } from './helpers.ts';

type App = ReturnType<typeof testApp>;
type Entries = [string, string][];

/** A clock in October of the given AD year: each test issues in its own fiscal year, so numbers start at 0001. */
const octoberOf = (year: number) => ({ now: () => new Date(`${year}-10-14T04:00:00.000Z`) });
const fyOfOctober = (year: number) => `${year + 57}-${String((year + 58) % 100).padStart(2, '0')}`;

let n = 0;

const row = (id: string) =>
  env.DB.prepare(`SELECT * FROM invoices WHERE id = ?`).bind(id).first<Record<string, string | number | null>>();
const items = (id: string) =>
  env.DB.prepare(
    `SELECT description, taxable, rate_input_paisa, qty_milli, rate_paisa, amount_paisa FROM invoice_items WHERE invoice_id = ? ORDER BY position`,
  )
    .bind(id)
    .all()
    .then((r) => r.results);
const audits = (id: string) =>
  env.DB.prepare(`SELECT action FROM audit_log WHERE entity_type = 'invoice' AND entity_id = ? ORDER BY at, id`)
    .bind(id)
    .all<{ action: string }>()
    .then((r) => r.results.map((a) => a.action));

const postForm = (t: App, path: string, entries: Entries, headers: Record<string, string> = {}) =>
  t.request(path, { method: 'POST', body: new URLSearchParams(entries), headers });

async function newClient(t: App, name = `Hotel Niwas ${++n}`) {
  const res = await t.post('/clients', { name, address: 'Barahipath, Pokhara-06' });
  return res.headers.get('location')?.split('/').pop() ?? '';
}

async function newDraft(t: App, clientId?: string) {
  const res = await t.post('/invoices', { client_id: clientId ?? (await newClient(t)) });
  expect(res.status).toBe(303);
  return res.headers.get('location')?.split('/').pop() ?? '';
}

function header(clientId: string, fields: Record<string, string> = {}): Entries {
  return Object.entries({
    client_id: clientId,
    project_id: '',
    vat_mode: 'inclusive',
    vat_percent: '13',
    discount: '0',
    due_date: '',
    note_text: 'This is a proforma invoice only. Tax invoice will be provided later once the transaction is successful.',
    internal_notes: '',
    ...fields,
  });
}

function lineEntries(
  ...lines: { description: string; rate: string; qty?: string; taxable?: boolean; from?: string; to?: string; ref?: string }[]
): Entries {
  return lines.flatMap(
    (l) =>
      [
        ['line_description', l.description],
        ['line_period_from', l.from ?? ''],
        ['line_period_to', l.to ?? ''],
        ['line_reference', l.ref ?? ''],
        ['line_taxable', l.taxable === false ? '0' : '1'],
        ['line_rate', l.rate],
        ['line_qty', l.qty ?? '1'],
      ] as Entries,
  );
}

const HOTEL_NIWAS_LINE = {
  description: 'DevOps, Domain Hosting, Business Emails and Web Maintenance Costs',
  rate: '17,000.00',
  from: '2025-09-21',
  to: '2026-09-20',
  ref: 'www.hotelniwas.com',
};

async function hotelNiwasDraft(t: App) {
  const clientId = await newClient(t);
  const id = await newDraft(t, clientId);
  const res = await postForm(t, `/invoices/${id}`, [...header(clientId), ...lineEntries(HOTEL_NIWAS_LINE)]);
  expect(res.status).toBe(303);
  return { id, clientId };
}

describe('drafts', () => {
  it('creates a draft with the defaults from Settings', async () => {
    const t = testApp();
    const id = await newDraft(t);
    expect(await row(id)).toMatchObject({ status: 'draft', vat_bps: 1300, number: null, created_by: 'staff@merodream.com' });
    expect(String((await row(id))?.note_text)).toMatch(/^This is a proforma invoice only/);
    expect(await audits(id)).toEqual(['create']);
  });

  it('saves lines and totals: the Hotel Niwas sample gives 15,044.25 + 1,955.75 = 17,000.00', async () => {
    const t = testApp();
    const { id } = await hotelNiwasDraft(t);
    expect(await row(id)).toMatchObject({
      vat_mode: 'inclusive',
      subtotal_paisa: 1_504_425,
      taxable_paisa: 1_504_425,
      vat_paisa: 195_575,
      total_paisa: 1_700_000,
      amount_in_words: 'Seventeen thousand rupees only',
    });
    expect(await items(id)).toEqual([
      {
        description: HOTEL_NIWAS_LINE.description,
        taxable: 1,
        rate_input_paisa: 1_700_000,
        qty_milli: 1000,
        rate_paisa: 1_504_425,
        amount_paisa: 1_504_425,
      },
    ]);
    const html = await (await t.request(`/invoices/${id}`)).text();
    expect(html).toContain('17,000.00');
  });

  it('ignores blank lines, replaces the lines on each save and audits the change', async () => {
    const t = testApp();
    const { id, clientId } = await hotelNiwasDraft(t);
    await postForm(t, `/invoices/${id}`, [
      ...header(clientId, { vat_mode: 'exclusive' }),
      ...lineEntries(
        { description: 'Remaining dues', rate: '6,492.80', taxable: false },
        { description: 'Hosting', rate: '6000' },
        { description: '', rate: '' },
      ),
    ]);
    expect((await items(id)).map((i) => (i as { description: string }).description)).toEqual(['Remaining dues', 'Hosting']);
    expect(await row(id)).toMatchObject({
      subtotal_paisa: 1_249_280,
      taxable_paisa: 600_000,
      vat_paisa: 78_000,
      total_paisa: 1_327_280,
    });
    expect(await audits(id)).toEqual(['create', 'update', 'update']);
  });

  it('rejects invalid lines and discounts with messages, changing nothing', async () => {
    const t = testApp();
    const { id, clientId } = await hotelNiwasDraft(t);
    const res = await postForm(t, `/invoices/${id}`, [
      ...header(clientId, { discount: '99999' }),
      ...lineEntries(
        { description: '', rate: '12.345' },
        { description: 'Ok', rate: '100', qty: '0', from: '2026-02-01', to: '2026-01-01' },
      ),
    ]);
    expect(res.status).toBe(422);
    const html = await res.text();
    expect(html).toContain('Description is required');
    expect(html).toContain('at most 2 decimals');
    expect(html).toContain('Quantity must be more than 0');
    expect(html).toContain('on or after');
    expect(await row(id)).toMatchObject({ total_paisa: 1_700_000 });
    const tooMuch = await postForm(t, `/invoices/${id}`, [
      ...header(clientId, { discount: '20000' }),
      ...lineEntries(HOTEL_NIWAS_LINE),
    ]);
    expect(tooMuch.status).toBe(422);
    expect(await tooMuch.text()).toContain('Discount cannot be more than');
  });

  it('shows live totals for the form as typed (HTMX)', async () => {
    const t = testApp();
    const { id, clientId } = await hotelNiwasDraft(t);
    const res = await postForm(t, `/invoices/${id}/totals`, [...header(clientId), ...lineEntries(HOTEL_NIWAS_LINE)], {
      'hx-request': 'true',
    });
    const html = await res.text();
    expect(html).toContain('1,955.75');
    expect(html).toContain('Seventeen thousand rupees only');
    expect(html).not.toContain('<html');
  });

  it('deletes a draft with its lines', async () => {
    const t = testApp();
    const { id } = await hotelNiwasDraft(t);
    expect((await t.post(`/invoices/${id}/delete`, {})).status).toBe(303);
    expect(await row(id)).toBeNull();
    expect(await items(id)).toEqual([]);
    expect(await audits(id)).toContain('delete');
  });
});

describe('issue', () => {
  it('numbers the proforma in the fiscal year of the Nepal date and freezes the snapshots', async () => {
    const t = testApp({ clock: octoberOf(2025) });
    const { id, clientId } = await hotelNiwasDraft(t);
    const res = await postForm(t, `/invoices/${id}/issue`, [...header(clientId), ...lineEntries(HOTEL_NIWAS_LINE)]);
    expect(res.status).toBe(303);
    const r = await row(id);
    expect(r).toMatchObject({ status: 'issued', fy: '2082-83', invoice_date: '2025-10-14', issued_by: 'staff@merodream.com' });
    expect(r?.number).toMatch(/^PI-2082-83-\d{4}$/);
    expect(JSON.parse(String(r?.seller_snapshot_json))).toMatchObject({
      name: 'Dream Mero Pvt. Ltd.',
      registrationNo: '271937/078/079',
    });
    expect(JSON.parse(String(r?.client_snapshot_json))).toMatchObject({ address: 'Barahipath, Pokhara-06' });
    expect(await audits(id)).toContain('issue');
  });

  it('gives 10 parallel issues 10 unique consecutive numbers', async () => {
    const year = 2026;
    const t = testApp({ clock: octoberOf(year) });
    const clientId = await newClient(t);
    const ids: string[] = [];
    for (let i = 0; i < 10; i++) {
      const id = await newDraft(t, clientId);
      await postForm(t, `/invoices/${id}`, [...header(clientId), ...lineEntries({ description: `Line ${i}`, rate: '100' })]);
      ids.push(id);
    }
    const results = await Promise.all(ids.map((id) => t.post(`/invoices/${id}/issue`, {})));
    expect(results.map((r) => r.status)).toEqual(Array(10).fill(303));
    const numbers = (await Promise.all(ids.map(row))).map((r) => String(r?.number)).sort();
    const fy = fyOfOctober(year);
    expect(numbers).toEqual(Array.from({ length: 10 }, (_, i) => `PI-${fy}-${String(i + 1).padStart(4, '0')}`));
    expect(await env.DB.prepare(`SELECT next_seq FROM invoice_counters WHERE fy = ?`).bind(fy).first()).toEqual({ next_seq: 11 });
  });

  it('issues once: a second issue changes nothing and consumes no number', async () => {
    const year = 2027;
    const t = testApp({ clock: octoberOf(year) });
    const { id } = await hotelNiwasDraft(t);
    await t.post(`/invoices/${id}/issue`, {});
    const first = await row(id);
    const again = await t.post(`/invoices/${id}/issue`, {});
    expect(again.status).toBe(409);
    expect(await row(id)).toEqual(first);
    expect(await env.DB.prepare(`SELECT next_seq FROM invoice_counters WHERE fy = ?`).bind(fyOfOctober(year)).first()).toEqual({
      next_seq: 2,
    });
  });

  it('saves the edits submitted with Issue in the same step', async () => {
    const t = testApp({ clock: octoberOf(2028) });
    const { id, clientId } = await hotelNiwasDraft(t);
    await postForm(t, `/invoices/${id}/issue`, [
      ...header(clientId, { vat_mode: 'exclusive' }),
      ...lineEntries({ description: 'Hosting', rate: '6000' }),
    ]);
    expect(await row(id)).toMatchObject({ status: 'issued', total_paisa: 678_000 });
  });

  it('refuses to issue without lines or for an archived client', async () => {
    const t = testApp({ clock: octoberOf(2029) });
    const empty = await newDraft(t);
    const res = await t.post(`/invoices/${empty}/issue`, {});
    expect(res.status).toBe(422);
    expect(await res.text()).toContain('at least one line');
    const { id, clientId } = await hotelNiwasDraft(t);
    await t.post(`/clients/${clientId}/archive`, {});
    const archived = await t.post(`/invoices/${id}/issue`, {});
    expect(archived.status).toBe(422);
    expect(await archived.text()).toContain('archived');
    expect(await row(id)).toMatchObject({ status: 'draft', number: null });
  });

  it('keeps an issued proforma unchanged: no edit, no delete, snapshot survives Settings changes', async () => {
    const t = testApp({ clock: octoberOf(2030) });
    const { id, clientId } = await hotelNiwasDraft(t);
    await t.post(`/invoices/${id}/issue`, {});
    const before = await row(id);
    const edit = await postForm(t, `/invoices/${id}`, [
      ...header(clientId),
      ...lineEntries({ description: 'Changed', rate: '1' }),
    ]);
    expect(edit.status).toBe(409);
    expect((await t.post(`/invoices/${id}/delete`, {})).status).toBe(409);
    expect(await row(id)).toEqual(before);
    await env.DB.prepare(`UPDATE settings SET company_name = 'Renamed Ltd.' WHERE id = 1`).run();
    const doc = (await (await t.request(`/invoices/${id}/document.json`)).json()) as {
      seller: { name: string };
      totals: unknown[];
    };
    await env.DB.prepare(`UPDATE settings SET company_name = 'Dream Mero Pvt. Ltd.' WHERE id = 1`).run();
    expect(doc.seller.name).toBe('Dream Mero Pvt. Ltd.');
    await expect(env.DB.prepare(`UPDATE invoice_items SET amount_paisa = 1 WHERE invoice_id = ?`).bind(id).run()).rejects.toThrow(
      /immutable/,
    );
  });
});

describe('cancel and duplicate', () => {
  it('cancels an issued proforma with a reason and keeps its number', async () => {
    const t = testApp({ clock: octoberOf(2031) });
    const { id } = await hotelNiwasDraft(t);
    expect((await t.post(`/invoices/${id}/cancel`, { reason: '' })).status).toBe(409); // still a draft
    await t.post(`/invoices/${id}/issue`, {});
    const noReason = await t.post(`/invoices/${id}/cancel`, { reason: '' });
    expect(noReason.status).toBe(422);
    expect((await t.post(`/invoices/${id}/cancel`, { reason: 'Client asked for a new period' })).status).toBe(303);
    expect(await row(id)).toMatchObject({
      status: 'cancelled',
      cancel_reason: 'Client asked for a new period',
      number: `PI-${fyOfOctober(2031)}-0001`,
    });
    expect(await audits(id)).toContain('cancel');
  });

  it('duplicates as a new draft with the same lines', async () => {
    const t = testApp({ clock: octoberOf(2032) });
    const { id } = await hotelNiwasDraft(t);
    await t.post(`/invoices/${id}/issue`, {});
    const res = await t.post(`/invoices/${id}/duplicate`, {});
    expect(res.status).toBe(303);
    const copy = res.headers.get('location')?.split('/').pop() ?? '';
    expect(copy).not.toBe(id);
    expect(await row(copy)).toMatchObject({ status: 'draft', number: null, total_paisa: 1_700_000, vat_mode: 'inclusive' });
    expect(await items(copy)).toEqual(await items(id));
    expect(await audits(copy)).toEqual(['duplicate']);
  });
});

describe('PDF', () => {
  async function issuedWithPdf(year: number) {
    const store = memoryFileStore();
    const t = testApp({ clock: octoberOf(year), files: store });
    const { id } = await hotelNiwasDraft(t);
    await t.post(`/invoices/${id}/issue`, {});
    const doc = await (await t.request(`/invoices/${id}/document.json`)).json();
    const pdf = await renderProforma(doc as Parameters<typeof renderProforma>[0], { fontMode: 'standard' });
    const put = (bytes: Uint8Array) =>
      t.request(`/invoices/${id}/pdf`, {
        method: 'PUT',
        body: bytes,
        headers: { 'content-type': 'application/pdf', 'content-length': String(bytes.length) },
      });
    return { t, id, store, pdf, put };
  }

  it('stores the browser-rendered PDF once, under invoices/{FY}/{number}.pdf, and serves it', async () => {
    const { t, id, store, pdf, put } = await issuedWithPdf(2033);
    const res = await put(pdf);
    expect(res.status).toBe(201);
    const r = await row(id);
    expect(r?.pdf_key).toBe(`invoices/2090-91/${r?.number}.pdf`);
    expect(r?.pdf_sha256).toMatch(/^[0-9a-f]{64}$/);
    expect(store.keys()).toContain(r?.pdf_key);
    const got = await t.request(`/invoices/${id}/pdf`);
    expect(got.headers.get('content-type')).toBe('application/pdf');
    expect(new Uint8Array(await got.arrayBuffer())).toEqual(pdf);
    expect((await audits(id)).filter((a) => a === 'pdf')).toHaveLength(1);
  });

  it('accepts a retry only with identical bytes', async () => {
    const { id, pdf, put } = await issuedWithPdf(2033);
    await put(pdf);
    expect((await put(pdf)).status).toBe(200);
    const other = new Uint8Array([...pdf, 0x0a]);
    expect((await put(other)).status).toBe(409);
    expect((await audits(id)).filter((a) => a === 'pdf')).toHaveLength(1);
  });

  it('rejects uploads for drafts, non-PDFs and PDFs of another proforma', async () => {
    const { t, put, pdf } = await issuedWithPdf(2033);
    const draft = await newDraft(t);
    const draftPut = await t.request(`/invoices/${draft}/pdf`, {
      method: 'PUT',
      body: pdf,
      headers: { 'content-length': String(pdf.length) },
    });
    expect(draftPut.status).toBe(409);
    expect((await put(new TextEncoder().encode('hello'))).status).toBe(422);
    const wrong = new TextEncoder().encode(`%PDF-1.7\n${pdfMarker('PI-0000-00-9999')}\n`);
    expect((await put(wrong)).status).toBe(422);
  });
});

describe('list', () => {
  it('filters by status and client', async () => {
    const t = testApp();
    const { clientId } = await hotelNiwasDraft(t);
    const other = await newClient(t, 'Other client for list');
    await newDraft(t, other);
    const html = await (
      await t.request(`/invoices?client=${clientId}&status=draft`, { headers: { 'hx-request': 'true' } })
    ).text();
    expect(html).toContain('17,000.00');
    expect(html).not.toContain('Other client for list');
  });
});
