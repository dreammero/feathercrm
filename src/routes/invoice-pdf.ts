// The printable document and its PDF. The browser renders the PDF from /invoices/:id/document.json and uploads it
// once; the database claim (pdf_key IS NULL) decides which upload is kept, because Garage ignores If-None-Match (PLAN.md §9).
import { and, eq, isNull, sql } from 'drizzle-orm';
import { Hono } from 'hono';
import { auditInvoiceIf } from '../audit.ts';
import { getClient } from '../db/repo/clients.ts';
import {
  getInvoice,
  itemsOf,
  sellerSnapshot,
  clientSnapshot,
  toDocumentItem,
  type InvoiceWithNames,
} from '../db/repo/invoices.ts';
import { loadSettings } from '../db/repo/settings.ts';
import { invoices } from '../db/schema.ts';
import { todayNpt } from '../domain/clock.ts';
import { buildDocument, pdfMarker, type ClientSnapshot, type DocumentSnapshot, type SellerSnapshot } from '../domain/document.ts';
import type { AppDeps } from '../ports/index.ts';
import type { AppEnv } from './env.ts';

const MAX_PDF_BYTES = 2 * 1024 * 1024;

/** Drafts print current Settings and client details; issued proformas print what was frozen at issue. */
export async function documentFor(deps: AppDeps, inv: InvoiceWithNames): Promise<DocumentSnapshot> {
  const settings = await loadSettings(deps);
  let seller: SellerSnapshot;
  let client: ClientSnapshot;
  if (inv.status === 'draft' || !inv.sellerSnapshotJson || !inv.clientSnapshotJson) {
    seller = sellerSnapshot(settings);
    const c = await getClient(deps.db, inv.clientId);
    client = c ? clientSnapshot(c) : { name: inv.clientName, address: '', panVat: null };
  } else {
    seller = JSON.parse(inv.sellerSnapshotJson) as SellerSnapshot;
    client = JSON.parse(inv.clientSnapshotJson) as ClientSnapshot;
  }
  const items = (await itemsOf(deps.db, inv.id)).map(toDocumentItem);
  const doc = buildDocument({ invoice: inv, items, seller, client, today: todayNpt(deps.clock.now()) });
  const url = (key: string | null, name: string) => (key ? `/settings/${name}` : undefined);
  return {
    ...doc,
    logoUrl: url(settings.logoKey, 'logo'),
    signatureUrl: url(settings.signatureKey, 'signature'),
    stampUrl: url(settings.stampKey, 'stamp'),
    paymentQrUrl: url(settings.paymentQrKey, 'payment-qr'),
  };
}

const pdfKey = (inv: InvoiceWithNames) => `invoices/${inv.fy}/${(inv.number ?? inv.id).replaceAll('/', '_')}.pdf`;

export async function sha256Hex(bytes: Uint8Array): Promise<string> {
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
  return [...digest].map((b) => b.toString(16).padStart(2, '0')).join('');
}

export const invoicePdfRoutes = new Hono<AppEnv>()
  .get('/invoices/:id/document.json', async (c) => {
    const deps = c.get('deps');
    const inv = await getInvoice(deps.db, c.req.param('id'));
    if (!inv) return c.json({ error: 'Not found' }, 404);
    c.header('cache-control', 'no-store');
    return c.json(await documentFor(deps, inv));
  })
  .get('/invoices/:id/pdf', async (c) => {
    const deps = c.get('deps');
    const inv = await getInvoice(deps.db, c.req.param('id'));
    if (!inv?.pdfKey) return c.notFound();
    let stored;
    try {
      stored = await deps.files.get(inv.pdfKey);
    } catch (e) {
      console.error('pdf download failed', inv.pdfKey, e);
      return c.text('File storage is unreachable right now. Please try again in a few minutes.', 502);
    }
    if (!stored) return c.text('The PDF is missing from storage. Open the proforma and generate it again.', 404);
    return c.body(stored.body, 200, {
      'content-type': 'application/pdf',
      'content-disposition': `inline; filename="${(inv.number ?? 'proforma').replaceAll('/', '_')}.pdf"`,
      'cache-control': 'private, no-store',
    });
  })
  .put('/invoices/:id/pdf', async (c) => {
    const deps = c.get('deps');
    const inv = await getInvoice(deps.db, c.req.param('id'));
    if (!inv) return c.text('Proforma not found.', 404);
    if (inv.status === 'draft' || !inv.number) return c.text('Issue the proforma before storing its PDF.', 409);
    if (Number(c.req.header('content-length') ?? MAX_PDF_BYTES + 1) > MAX_PDF_BYTES)
      return c.text('The PDF is larger than 2 MB.', 413);
    const bytes = new Uint8Array(await c.req.arrayBuffer());
    if (bytes.length > MAX_PDF_BYTES) return c.text('The PDF is larger than 2 MB.', 413);
    const text = new TextDecoder('latin1').decode(bytes);
    if (!text.startsWith('%PDF-') || !text.includes(pdfMarker(inv.number)))
      return c.text(`This is not the PDF of ${inv.number}.`, 422);

    const sha = await sha256Hex(bytes);
    const key = pdfKey(inv);
    // The claim and its audit entry: changes() is 1 only for the request that set pdf_key.
    const [claimed] = (await deps.db.batch([
      deps.db
        .update(invoices)
        .set({ pdfKey: key, pdfSha256: sha })
        .where(and(eq(invoices.id, inv.id), isNull(invoices.pdfKey)))
        .returning({ id: invoices.id }),
      auditInvoiceIf(
        deps,
        c.get('user').email,
        inv.id,
        'pdf',
        sql`json_object('key', ${key}, 'sha256', ${sha})`,
        sql`changes() = 1`,
      ),
    ])) as [{ id: string }[], unknown];

    let status: 200 | 201;
    if (claimed.length) status = 201;
    else {
      const current = await getInvoice(deps.db, inv.id);
      if (current?.pdfSha256 !== sha) return c.text('A different PDF is already stored for this proforma.', 409);
      status = 200; // a retry with identical bytes: write the object again in case the first write failed
    }
    try {
      await deps.files.put(key, bytes, { contentType: 'application/pdf' });
    } catch (e) {
      console.error('pdf upload failed', key, e);
      return c.text('File storage is unreachable right now. The PDF will be stored when you try again.', 502);
    }
    return c.text(status === 201 ? 'PDF stored.' : 'PDF stored again.', status);
  });
