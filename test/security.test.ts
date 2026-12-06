import { describe, expect, it } from 'vitest';
import { testApp } from './helpers.ts';

describe('request pipeline', () => {
  it('sends requests without a signed-in user to the sign-in page', async () => {
    const t = testApp({ user: null });
    const res = await t.request('/settings');
    expect(res.status).toBe(302);
    expect(res.headers.get('location')).toBe('/sign-in');
    expect((await t.post('/settings/counters', { fy: '2083-84', next_seq: '2' })).status).toBe(401);
  });

  it('rejects cross-site form posts (CSRF)', async () => {
    const { request } = testApp();
    const res = await request('/settings/counters', {
      method: 'POST',
      headers: { origin: 'https://evil.example', 'content-type': 'application/x-www-form-urlencoded' },
      body: 'fy=2082-83&next_seq=99',
    });
    expect(res.status).toBe(403);
  });

  it('sets security headers', async () => {
    const res = await testApp().request('/settings');
    expect(res.headers.get('content-security-policy')).toContain("default-src 'self'");
    expect(res.headers.get('x-content-type-options')).toBe('nosniff');
    expect(res.headers.get('x-frame-options')).toBe('DENY');
  });

  it('shows the signed-in user and the main navigation', async () => {
    const html = await (await testApp().request('/settings')).text();
    expect(html).toContain('staff@merodream.com');
    for (const link of ['/clients', '/projects', '/invoices', '/schedules', '/settings', '/audit'])
      expect(html).toContain(`href="${link}"`);
  });

  it('returns a friendly 404', async () => {
    const res = await testApp().request('/nope');
    expect(res.status).toBe(404);
    expect(await res.text()).toContain('Page not found');
  });

  it('records the audit trail page', async () => {
    const { post, request } = testApp();
    await post('/settings/counters', { fy: '2083-84', next_seq: '2' });
    const html = await (await request('/audit')).text();
    expect(html).toContain('invoice_counter');
  });
});
