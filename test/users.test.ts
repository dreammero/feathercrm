import { env } from 'cloudflare:workers';
import { beforeEach, describe, expect, it } from 'vitest';
import { addUser, sessionApp, signIn, wipeUsers } from './fixtures.ts';
import { testApp } from './helpers.ts';

beforeEach(wipeUsers);

const user = (email: string) =>
  env.DB.prepare('SELECT email, name, role, active, created_by FROM users WHERE email = ?').bind(email).first();
const userAudits = (...emails: string[]) =>
  env.DB.prepare(
    `SELECT a.action FROM audit_log a JOIN users u ON u.id = a.entity_id
     WHERE a.entity_type = 'user' AND u.email IN (${emails.map(() => '?').join(', ')}) ORDER BY a.at, a.id`,
  )
    .bind(...emails)
    .all<{ action: string }>()
    .then((r) => r.results.map((a) => a.action));

describe('users', () => {
  it('only admins see and manage users', async () => {
    const member = testApp({ role: 'member' });
    expect((await member.request('/users')).status).toBe(403);
    expect((await member.post('/users', { email: 'x@merodream.com', role: 'member' })).status).toBe(403);
    expect(await (await member.request('/')).text()).not.toContain('href="/users"');

    const admin = testApp();
    expect(await (await admin.request('/')).text()).toContain('href="/users"');
    expect((await admin.request('/users')).status).toBe(200);
  });

  it('adds a user once, with a lower-cased email, and records it', async () => {
    const t = testApp();
    const res = await t.post('/users', { email: 'Bikash@MeroDream.com', name: 'Bikash', role: 'member' });
    expect(res.status).toBe(303);
    expect(await user('bikash@merodream.com')).toEqual({
      email: 'bikash@merodream.com',
      name: 'Bikash',
      role: 'member',
      active: 1,
      created_by: 'staff@merodream.com',
    });
    expect(await (await t.request('/users')).text()).toContain('bikash@merodream.com');

    const again = await t.post('/users', { email: 'bikash@merodream.com', role: 'admin' });
    expect(again.status).toBe(422);
    expect(await again.text()).toContain('already has an account');
    expect(await userAudits('bikash@merodream.com')).toEqual(['create']);
  });

  it('keeps at least one active admin', async () => {
    const only = await addUser('owner@merodream.com', { role: 'admin' });
    const t = testApp();
    for (const action of ['make_member', 'deactivate']) {
      const res = await t.post(`/users/${only}`, { action });
      expect(res.status).toBe(409);
      expect(await res.text()).toContain('Keep at least one active admin');
    }
    expect(await user('owner@merodream.com')).toMatchObject({ role: 'admin', active: 1 });

    const second = await addUser('second@merodream.com');
    expect((await t.post(`/users/${second}`, { action: 'make_admin' })).status).toBe(303);
    expect((await t.post(`/users/${only}`, { action: 'make_member' })).status).toBe(303);
    expect(await user('owner@merodream.com')).toMatchObject({ role: 'member' });
    expect(await userAudits('owner@merodream.com', 'second@merodream.com')).toEqual(['make_admin', 'make_member']);
  });

  it('signs a deactivated user out everywhere, and lets them back in after reactivation', async () => {
    const id = await addUser('anita@merodream.com');
    const site = sessionApp();
    const cookie = await signIn(site, 'anita@merodream.com');
    expect((await site.request('/clients', { headers: { cookie } })).status).toBe(200);

    const admin = testApp();
    expect((await admin.post(`/users/${id}`, { action: 'deactivate' })).status).toBe(303);
    expect((await site.request('/clients', { headers: { cookie } })).status).toBe(302);
    const sessions = await env.DB.prepare('SELECT count(*) AS n FROM sessions').first<{ n: number }>();
    expect(sessions?.n).toBe(0);

    expect((await admin.post(`/users/${id}`, { action: 'reactivate' })).status).toBe(303);
    const back = await signIn(site, 'anita@merodream.com');
    expect((await site.request('/clients', { headers: { cookie: back } })).status).toBe(200);
  });

  it('gives members everything except user management', async () => {
    const id = await addUser('anita@merodream.com');
    const site = sessionApp();
    const cookie = await signIn(site, 'anita@merodream.com');
    expect((await site.request('/settings', { headers: { cookie } })).status).toBe(200);
    expect((await site.request('/users', { headers: { cookie } })).status).toBe(403);
    expect((await site.request(`/users/${id}`, { method: 'POST', headers: { cookie } })).status).toBe(403);
  });
});
