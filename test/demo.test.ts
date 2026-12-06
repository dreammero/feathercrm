// Demo requests from the public landing page: stored, emailed to the company address, limited per sender,
// silently dropped when the honeypot is filled, and listed for admins to mark contacted.
import { env } from 'cloudflare:workers';
import { describe, expect, it } from 'vitest';
import { APP_URL, testApp } from './helpers.ts';

const NOW = new Date('2026-12-05T04:15:00.000Z');
const anon = (overrides: Parameters<typeof testApp>[0] = {}) => testApp({ user: null, clock: { now: () => NOW }, ...overrides });
const ask = (t: ReturnType<typeof testApp>, fields: Record<string, string>, ip = '203.0.113.7') =>
  t.post('/demo', fields, { 'cf-connecting-ip': ip });
const stored = (email: string) =>
  env.DB.prepare(`SELECT * FROM demo_requests WHERE email = ?`).bind(email).all<Record<string, string | null>>();

describe('demo requests', () => {
  it('stores a request, emails the company address and thanks the visitor', async () => {
    await env.DB.prepare(`UPDATE settings SET email = 'office@merodream.com' WHERE id = 1`).run();
    const t = anon();
    const res = await ask(t, {
      email: 'Owner@Hotel.example',
      name: 'Sita',
      company: 'Hotel Lakeside',
      message: 'Ten invoices a month',
    });
    expect(res.status).toBe(303);
    expect(res.headers.get('location')).toBe('/?demo=sent#demo');
    const rows = (await stored('owner@hotel.example')).results;
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      name: 'Sita',
      company: 'Hotel Lakeside',
      message: 'Ten invoices a month',
      contacted_at: null,
    });
    expect(rows[0]?.ip_hash).toMatch(/^[0-9a-f]{64}$/);
    expect(rows[0]?.ip_hash).not.toContain('203.0.113.7');

    expect(t.deps.sent).toHaveLength(1);
    expect(t.deps.sent[0]?.to).toEqual(['office@merodream.com']);
    expect(t.deps.sent[0]?.replyTo).toBe('owner@hotel.example');
    expect(t.deps.sent[0]?.subject).toContain('owner@hotel.example');
    expect(t.deps.sent[0]?.text).toContain('Hotel Lakeside');
    expect(t.deps.sent[0]?.text).toContain(`${APP_URL}/demo-requests`);

    const page = await (await anon().request('/?demo=sent')).text();
    expect(page).toContain('Your demo request is in. We reply by email.');
  });

  it('asks again for a missing or malformed address', async () => {
    const res = await ask(anon(), { email: 'not-an-address' });
    expect(res.status).toBe(422);
    expect(await res.text()).toContain('aria-invalid="true"');
  });

  it('drops a request whose hidden field was filled, without telling the sender', async () => {
    const t = anon();
    const res = await ask(t, { email: 'bot@spam.example', website: 'http://spam.example' });
    expect(res.status).toBe(303);
    expect((await stored('bot@spam.example')).results).toHaveLength(0);
    expect(t.deps.sent).toHaveLength(0);
  });

  it('takes at most three requests an hour from one address', async () => {
    const t = anon();
    for (let i = 0; i < 3; i++) expect((await ask(t, { email: `n${i}@limit.example` }, '198.51.100.9')).status).toBe(303);
    const res = await ask(t, { email: 'n3@limit.example' }, '198.51.100.9');
    expect(res.status).toBe(429);
    expect(await res.text()).toContain('Too many requests');
    expect((await stored('n3@limit.example')).results).toHaveLength(0);
    // Another address still gets through.
    expect((await ask(t, { email: 'other@limit.example' }, '198.51.100.10')).status).toBe(303);
  });

  it('sends no email in local development', async () => {
    const t = anon({ config: { appUrl: 'http://localhost:8787', mailFrom: { email: 'a@b.c', name: 'F' }, devSignIn: true } });
    const res = await t.request('/demo', {
      method: 'POST',
      body: new URLSearchParams({ email: 'dev@local.example' }),
      headers: { origin: 'http://localhost:8787', 'cf-connecting-ip': '192.0.2.1' },
    });
    expect(res.status).toBe(303);
    expect((await stored('dev@local.example')).results).toHaveLength(1);
    expect(t.deps.sent).toHaveLength(0);
  });

  it('lists requests for admins, who mark them contacted (audited); members cannot see them', async () => {
    const admin = testApp({ clock: { now: () => NOW } });
    const list = await (await admin.request('/demo-requests')).text();
    expect(list).toContain('owner@hotel.example');
    expect(list).toContain('Hotel Lakeside');
    expect(list).toContain('href="/demo-requests"'); // in the admin nav

    const id = (await stored('owner@hotel.example')).results[0]?.id ?? '';
    expect((await admin.post(`/demo-requests/${id}/contacted`, {})).status).toBe(303);
    const row = (await stored('owner@hotel.example')).results[0];
    expect(row?.contacted_by).toBe('staff@merodream.com');
    expect(row?.contacted_at).toBe(NOW.toISOString());
    const audit = await env.DB.prepare(`SELECT action FROM audit_log WHERE entity_type = 'demo_request' AND entity_id = ?`)
      .bind(id)
      .all();
    expect(audit.results).toEqual([{ action: 'contacted' }]);

    const member = testApp({ role: 'member' });
    expect((await member.request('/demo-requests')).status).toBe(403);
    expect(await (await member.request('/')).text()).not.toContain('href="/demo-requests"');
  });
});
