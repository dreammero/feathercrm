import { env } from 'cloudflare:workers';
import { beforeEach, describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.tsx';
import { devSignInAllowed, sha256Hex } from '../src/domain/auth.ts';
import { runDailyJobs } from '../src/jobs/daily.ts';
import { addUser, linkToken, mutableClock, sessionApp, signIn, wipeUsers } from './fixtures.ts';
import { APP_URL, testDeps } from './helpers.ts';

beforeEach(wipeUsers);

describe('signing in with an emailed link', () => {
  it('shows the landing page at / and sends visitors without a session from other pages to sign-in', async () => {
    const t = sessionApp();
    const landing = await t.request('/');
    expect(landing.status).toBe(200);
    const html = await landing.text();
    expect(html).toContain('Proforma CRM for Nepali firms');
    expect(html).toContain('href="/sign-in"');
    expect(html).not.toContain('class="sidebar"');
    for (const path of ['/privacy', '/terms']) expect((await t.request(path)).status).toBe(200);

    const page = await t.request('/clients');
    expect(page.status).toBe(302);
    expect(page.headers.get('location')).toBe('/sign-in');

    const htmx = await t.request('/clients', { headers: { 'hx-request': 'true' } });
    expect(htmx.status).toBe(401);
    expect(htmx.headers.get('hx-redirect')).toBe('/sign-in');

    expect((await t.post('/clients', { name: 'X' })).status).toBe(401);
    expect((await t.request('/sign-in')).status).toBe(200);
  });

  it('emails one link to an active user and answers the same for unknown and deactivated addresses', async () => {
    await addUser('anita@merodream.com');
    await addUser('gone@merodream.com', { active: false });
    const t = sessionApp();

    const pages = [];
    for (const email of ['Anita@MeroDream.com', 'gone@merodream.com', 'nobody@merodream.com']) {
      const res = await t.post('/sign-in', { email });
      expect(res.status).toBe(200);
      pages.push((await res.text()).replaceAll(email.toLowerCase(), '{email}'));
    }
    expect(pages[0]).toContain('Check your email');
    expect(pages[1]).toBe(pages[0]);
    expect(pages[2]).toBe(pages[0]);

    expect(t.deps.sent).toHaveLength(1);
    const [mail] = t.deps.sent;
    if (!mail) throw new Error('no email sent');
    expect(mail.to).toEqual(['anita@merodream.com']);
    expect(mail.from).toEqual(t.deps.config.mailFrom);
    expect(mail.subject).toBe('Sign in to Feather CRM');
    expect(mail.text).toContain(`${APP_URL}/sign-in/verify?token=`);
    expect(mail.text).toContain('15 minutes');

    // Only a hash of the token is stored.
    const token = linkToken(mail);
    const stored = await env.DB.prepare('SELECT token_hash FROM sign_in_tokens').all<{ token_hash: string }>();
    expect(stored.results.map((r) => r.token_hash)).toEqual([await sha256Hex(token)]);
  });

  it('asks for a valid email address', async () => {
    const res = await sessionApp().post('/sign-in', { email: 'not an email' });
    expect(res.status).toBe(422);
    expect(await res.text()).toContain('enter a valid email address');
  });

  it('opens a confirmation page, then signs in once with a 30-day session cookie', async () => {
    await addUser('anita@merodream.com');
    const t = sessionApp();
    await t.post('/sign-in', { email: 'anita@merodream.com' });
    const token = linkToken(t.deps.sent[0] ?? { text: '' });

    // Mail scanners open links: GET only shows a button, so it can be opened any number of times.
    for (let i = 0; i < 2; i++) {
      const page = await t.request(`/sign-in/verify?token=${token}`);
      expect(page.status).toBe(200);
      const html = await page.text();
      expect(html).toContain('anita@merodream.com');
      expect(html).toContain('action="/sign-in/verify"');
    }

    const res = await t.post('/sign-in/verify', { token });
    expect(res.status).toBe(303);
    expect(res.headers.get('location')).toBe('/');
    const setCookie = res.headers.get('set-cookie') ?? '';
    expect(setCookie).toMatch(/^feather_session=[A-Za-z0-9_-]{43};/);
    for (const attr of ['HttpOnly', 'Secure', 'SameSite=Lax', 'Path=/', 'Max-Age=2592000']) expect(setCookie).toContain(attr);

    const cookie = setCookie.split(';')[0] ?? '';
    const home = await t.request('/', { headers: { cookie } });
    expect(home.status).toBe(200);
    expect(await home.text()).toContain('anita@merodream.com');

    const stored = await env.DB.prepare('SELECT id_hash FROM sessions').all<{ id_hash: string }>();
    expect(stored.results.map((r) => r.id_hash)).toEqual([await sha256Hex(cookie.split('=')[1] ?? '')]);

    const again = await t.post('/sign-in/verify', { token });
    expect(again.status).toBe(400);
    expect(await again.text()).toContain('expired or has already been used');

    const audit = await env.DB.prepare(`SELECT actor_email, action FROM audit_log WHERE entity_type = 'user'`).all();
    expect(audit.results).toContainEqual({ actor_email: 'anita@merodream.com', action: 'sign_in' });
  });

  it('refuses a link after 15 minutes', async () => {
    await addUser('anita@merodream.com');
    const clock = mutableClock();
    const t = sessionApp(clock);
    await t.post('/sign-in', { email: 'anita@merodream.com' });
    clock.advanceMinutes(16);
    const res = await t.post('/sign-in/verify', { token: linkToken(t.deps.sent[0] ?? { text: '' }) });
    expect(res.status).toBe(400);
    expect(res.headers.get('set-cookie')).toBeNull();
  });

  it('refuses a link of a user deactivated after it was sent', async () => {
    await addUser('anita@merodream.com');
    const t = sessionApp();
    await t.post('/sign-in', { email: 'anita@merodream.com' });
    await env.DB.prepare(`UPDATE users SET active = 0`).run();
    expect((await t.post('/sign-in/verify', { token: linkToken(t.deps.sent[0] ?? { text: '' }) })).status).toBe(400);
  });

  it('sends at most 5 links per address per hour', async () => {
    await addUser('anita@merodream.com');
    const clock = mutableClock();
    const t = sessionApp(clock);
    for (let i = 0; i < 6; i++) await t.post('/sign-in', { email: 'anita@merodream.com' });
    expect(t.deps.sent).toHaveLength(5);
    clock.advanceMinutes(61);
    await t.post('/sign-in', { email: 'anita@merodream.com' });
    expect(t.deps.sent).toHaveLength(6);
  });

  it('ends the session after 30 days and on sign-out', async () => {
    await addUser('anita@merodream.com');
    const clock = mutableClock();
    const t = sessionApp(clock);
    const cookie = await signIn(t, 'anita@merodream.com');

    clock.advanceMinutes(30 * 24 * 60 - 1);
    expect((await t.request('/clients', { headers: { cookie } })).status).toBe(200);
    expect(await (await t.request('/', { headers: { cookie } })).text()).toContain('class="sidebar"'); // the dashboard
    clock.advanceMinutes(2);
    expect((await t.request('/clients', { headers: { cookie } })).status).toBe(302);
    expect(await (await t.request('/', { headers: { cookie } })).text()).toContain('Proforma CRM for Nepali firms');

    const second = await signIn(t, 'anita@merodream.com');
    const out = await t.request('/sign-out', { method: 'POST', headers: { cookie: second } });
    expect(out.status).toBe(303);
    expect(out.headers.get('location')).toBe('/sign-in');
    expect(out.headers.get('set-cookie')).toContain('Max-Age=0');
    expect((await t.request('/clients', { headers: { cookie: second } })).status).toBe(302);
  });

  it('ignores unknown session cookies and cross-site sign-in posts', async () => {
    await addUser('anita@merodream.com');
    const t = sessionApp();
    const res = await t.request('/clients', { headers: { cookie: 'feather_session=forged' } });
    expect(res.status).toBe(302);

    const cross = await t.request('/sign-in', {
      method: 'POST',
      headers: { origin: 'https://evil.example', 'content-type': 'application/x-www-form-urlencoded' },
      body: 'email=anita%40merodream.com',
    });
    expect(cross.status).toBe(403);
    expect(t.deps.sent).toHaveLength(0);
  });

  it('removes expired sessions and links in the daily job', async () => {
    await addUser('anita@merodream.com');
    const clock = mutableClock();
    const t = sessionApp(clock);
    await signIn(t, 'anita@merodream.com');
    await t.post('/sign-in', { email: 'anita@merodream.com' });
    clock.advanceMinutes(31 * 24 * 60);
    await runDailyJobs(t.deps);
    const count = async (table: string) => (await env.DB.prepare(`SELECT count(*) AS n FROM ${table}`).first<{ n: number }>())?.n;
    expect(await count('sessions')).toBe(0);
    expect(await count('sign_in_tokens')).toBe(0);
  });
});

describe('local sign-in without email (development only)', () => {
  const LOCAL = 'http://localhost:8787';

  it('is allowed only for ENVIRONMENT=development with a local APP_URL', () => {
    expect(devSignInAllowed({ ENVIRONMENT: 'development', APP_URL: 'http://localhost:8787' })).toBe(true);
    expect(devSignInAllowed({ ENVIRONMENT: 'development', APP_URL: 'http://127.0.0.1:8787' })).toBe(true);
    // Production: no ENVIRONMENT, or any other value, or a public APP_URL.
    expect(devSignInAllowed({ APP_URL: 'http://localhost:8787' })).toBe(false);
    expect(devSignInAllowed({ ENVIRONMENT: 'production', APP_URL: 'http://localhost:8787' })).toBe(false);
    expect(devSignInAllowed({ ENVIRONMENT: 'Development', APP_URL: 'http://localhost:8787' })).toBe(false);
    expect(devSignInAllowed({ ENVIRONMENT: 'development', APP_URL: 'https://crm.merodream.com' })).toBe(false);
    expect(devSignInAllowed({ ENVIRONMENT: 'development', APP_URL: 'http://localhost.merodream.com' })).toBe(false);
    expect(devSignInAllowed({ ENVIRONMENT: 'development', APP_URL: 'not a url' })).toBe(false);
  });

  function localApp(devSignIn: boolean) {
    const deps = testDeps({
      sessions: true,
      config: { appUrl: LOCAL, mailFrom: { email: 'no-reply@crm.test', name: 'Feather CRM' }, devSignIn },
    });
    const app = buildApp(deps);
    const post = (url: string, fields: Record<string, string>) =>
      app.request(url, { method: 'POST', body: new URLSearchParams(fields), headers: { origin: LOCAL } });
    return { deps, app, post };
  }

  it('shows the link on the page instead of emailing it, and the link signs in', async () => {
    await addUser('anita@merodream.com');
    const t = localApp(true);
    expect(await (await t.app.request(`${LOCAL}/sign-in`)).text()).toContain('no email is sent');

    const res = await t.post(`${LOCAL}/sign-in`, { email: 'anita@merodream.com' });
    expect(res.status).toBe(200);
    const html = await res.text();
    expect(t.deps.sent).toHaveLength(0);
    const token = linkToken({ text: html });
    expect(token).toHaveLength(43);

    const verify = await t.post(`${LOCAL}/sign-in/verify`, { token });
    expect(verify.status).toBe(303);
    expect(verify.headers.get('set-cookie')).toMatch(/^feather_session=[A-Za-z0-9_-]{43};/);
  });

  it('says so when the address has no active account, and gives no link', async () => {
    await addUser('gone@merodream.com', { active: false });
    const t = localApp(true);
    for (const email of ['gone@merodream.com', 'nobody@merodream.com']) {
      const html = await (await t.post(`${LOCAL}/sign-in`, { email })).text();
      expect(html).toContain('pnpm user:add');
      expect(linkToken({ text: html })).toBe('');
    }
  });

  it('emails as usual when the request does not come to a local address', async () => {
    await addUser('anita@merodream.com');
    const t = localApp(true);
    const html = await (await t.post(`https://crm.merodream.com/sign-in`, { email: 'anita@merodream.com' })).text();
    expect(html).toContain('Check your email');
    expect(linkToken({ text: html })).toBe('');
    expect(t.deps.sent).toHaveLength(1);
  });

  it('emails as usual when it is off', async () => {
    await addUser('anita@merodream.com');
    const t = localApp(false);
    const html = await (await t.post(`${LOCAL}/sign-in`, { email: 'anita@merodream.com' })).text();
    expect(html).toContain('Check your email');
    expect(html).not.toContain('no email is sent');
    expect(linkToken({ text: html })).toBe('');
    expect(t.deps.sent).toHaveLength(1);
  });
});
