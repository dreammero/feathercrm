// Audit log: a timeline of readable entries with relative times, filters and paging (PLAN.md §11).
import { env } from 'cloudflare:workers';
import { describe, expect, it } from 'vitest';
import { describeEntry, relativeTime } from '../src/domain/audit-view.ts';
import { testApp } from './helpers.ts';

// 2026-12-05 10:00 in Nepal.
const NOW = new Date('2026-12-05T04:15:00.000Z');

describe('relative time', () => {
  const ago = (ms: number) => relativeTime(new Date(NOW.getTime() - ms).toISOString(), NOW);
  const MIN = 60_000;
  it('counts minutes, then hours within the Nepal day, then days', () => {
    expect(ago(20_000)).toBe('just now');
    expect(ago(2 * MIN)).toBe('2m ago');
    expect(ago(59 * MIN)).toBe('59m ago');
    expect(ago(60 * MIN)).toBe('1h ago');
    expect(ago(9 * 60 * MIN)).toBe('9h ago'); // 01:00 the same Nepal day
    expect(ago(11 * 60 * MIN)).toBe('Yesterday'); // 23:00 the day before, under 24 hours
    expect(ago(30 * 60 * MIN)).toBe('Yesterday');
    expect(ago(2 * 24 * 60 * MIN)).toBe('2 days ago');
    expect(ago(6 * 24 * 60 * MIN)).toBe('6 days ago');
    expect(ago(8 * 24 * 60 * MIN)).toBe('Nov 27, 2026');
  });
  it('treats a time slightly ahead of the clock as just now', () => {
    expect(relativeTime(new Date(NOW.getTime() + 5_000).toISOString(), NOW)).toBe('just now');
  });
});

describe('entry text', () => {
  const entry = (entityType: string, action: string, details: Record<string, unknown> | null = null) => ({
    entityType,
    entityId: 'x1',
    action,
    details,
  });
  it('titles an entry with what happened and the name of the thing it happened to', () => {
    expect(describeEntry(entry('invoice', 'issue'), 'PI-2083-84-0007').title).toBe('Issued proforma PI-2083-84-0007');
    expect(describeEntry(entry('invoice', 'paid', { number: 'PI-1', paid_on: '2026-12-02' })).title).toBe('Marked PI-1 paid');
    expect(describeEntry(entry('invoice', 'paid', { number: 'PI-1', paid_on: '2026-12-02' })).description).toBe(
      'Paid on Dec 2, 2026',
    );
    expect(describeEntry(entry('client', 'create', { name: 'Plant Basti' })).title).toBe('Created client Plant Basti');
    expect(describeEntry(entry('client', 'archive'), 'Plant Basti').title).toBe('Archived client Plant Basti');
    expect(describeEntry(entry('user', 'sign_in'), 'anita@merodream.com').title).toBe('Signed in');
    expect(describeEntry({ ...entry('invoice_counter', 'raise', { from: 1, to: 9 }), entityId: '2083-84' }).title).toBe(
      'Raised proforma numbering for 2083-84',
    );
  });
  it('describes edits by the fields that changed, and leaves out ids', () => {
    const e = describeEntry(entry('client', 'update', { name: 'A', pan_vat: '1', client_id: 'c1' }), 'A');
    expect(e.description).toBe('Changed name, PAN/VAT');
    expect(describeEntry(entry('invoice', 'cancel', { number: 'PI-2', reason: 'Wrong client' })).description).toBe(
      'Reason: Wrong client',
    );
  });
  it('tags the entity and the action, with a tone for the action', () => {
    expect(describeEntry(entry('invoice', 'cancel', { number: 'PI-2' })).tags).toEqual([
      { label: 'proforma', tone: 'plain' },
      { label: 'cancelled', tone: 'danger' },
    ]);
    expect(describeEntry(entry('invoice', 'paid', { number: 'PI-2' })).tags[1]).toEqual({ label: 'paid', tone: 'ok' });
  });
});

describe('audit page', () => {
  async function seed() {
    const rows = [
      ['a1', '2026-12-05T04:13:00.000Z', 'anita@merodream.com', 'client', 'au-c1', 'create', '{"name":"Hotel Niwas"}'],
      ['a2', '2026-12-05T03:15:00.000Z', 'ram@merodream.com', 'invoice', 'au-i1', 'issue', null],
      ['a3', '2026-12-04T10:00:00.000Z', 'anita@merodream.com', 'invoice_counter', '2083-84', 'raise', '{"from":1,"to":5}'],
      ...Array.from({ length: 55 }, (_, i) => [
        `b${String(i).padStart(2, '0')}`,
        `2026-11-${String(1 + (i % 20)).padStart(2, '0')}T05:00:00.000Z`,
        'ram@merodream.com',
        'project',
        'au-p1',
        'update',
        '{"notes":"x"}',
      ]),
    ];
    await env.DB.batch([
      env.DB.prepare(
        `INSERT INTO clients (id, name, created_at, updated_at) VALUES ('au-c1', 'Hotel Niwas Renamed', '2026-01-01', '2026-01-01')`,
      ),
      env.DB.prepare(
        `INSERT INTO invoices (id, client_id, status, number, invoice_date, total_paisa, vat_bps, note_text, created_by, created_at, updated_at)
         VALUES ('au-i1', 'au-c1', 'issued', 'PI-2083-84-0042', '2026-12-05', 100, 1300, 'n', 'a@b.c', '2026-12-05', '2026-12-05')`,
      ),
      env.DB.prepare(
        `INSERT INTO projects (id, client_id, name, status, created_at, updated_at) VALUES ('au-p1', 'au-c1', 'Booking site', 'active', '2026-01-01', '2026-01-01')`,
      ),
      ...rows.map((r) =>
        env.DB.prepare(
          `INSERT INTO audit_log (id, at, actor_email, entity_type, entity_id, action, details_json) VALUES (?, ?, ?, ?, ?, ?, ?)`,
        ).bind(...r),
      ),
    ]);
  }

  it('shows a timeline with current names, actors, tags and relative times, newest first', async () => {
    await seed();
    const html = await (await testApp({ clock: { now: () => NOW } }).request('/audit')).text();
    expect(html).toContain('class="timeline"');
    expect(html).toContain('Created client Hotel Niwas Renamed');
    expect(html).toContain('Issued proforma PI-2083-84-0042');
    expect(html).toContain('<time datetime="2026-12-05T04:13:00.000Z"');
    expect(html).toContain('2m ago');
    expect(html).toContain('1h ago');
    expect(html).toContain('Yesterday');
    expect(html.indexOf('Hotel Niwas Renamed')).toBeLessThan(html.indexOf('PI-2083-84-0042'));
    // 50 entries a page, then a link to older ones.
    expect(html.match(/class="timeline-item"/g)).toHaveLength(50);
    const older = html.match(/href="(\/audit\?before=[^"]+)"/)?.[1]?.replaceAll('&amp;', '&');
    expect(older).toBeTruthy();
    const next = await (await testApp({ clock: { now: () => NOW } }).request(older ?? '')).text();
    expect(next.match(/class="timeline-item"/g)).toHaveLength(8);
    expect(next).not.toContain('Hotel Niwas Renamed');
    expect(next).not.toContain('href="/audit?before=');
  });

  it('filters by entity, action and actor, and shows the active filters', async () => {
    const t = testApp({ clock: { now: () => NOW } });
    const byActor = await (await t.request('/audit?actor=anita%40merodream.com')).text();
    expect(byActor.match(/class="timeline-item"/g)).toHaveLength(2);
    expect(byActor).toContain('Raised proforma numbering for 2083-84');
    const byAction = await (await t.request('/audit?entity=invoice&action=issue')).text();
    expect(byAction.match(/class="timeline-item"/g)).toHaveLength(1);
    expect(byAction).toContain('class="filter-chip"');
    const one = await (await t.request('/audit?entity=project&id=au-p1')).text();
    expect(one.match(/class="timeline-item"/g)).toHaveLength(50);
    expect(one).toContain('Edited project Booking site');
    const none = await (await t.request('/audit?entity=schedule')).text();
    expect(none).toContain('No entries match');
  });
});
