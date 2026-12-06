import { env } from 'cloudflare:workers';
import { describe, expect, it } from 'vitest';
import { memoryFileStore } from '../src/adapters/memory.ts';
import { MAX_UPLOAD_BYTES } from '../src/domain/uploads.ts';
import type { FileStore } from '../src/ports/index.ts';
import { newDraft } from './fixtures.ts';
import { testApp } from './helpers.ts';

const HX = { 'hx-request': 'true' };
let n = 0;

const audits = (type: string, id: string) =>
  env.DB.prepare(`SELECT action, details_json FROM audit_log WHERE entity_type = ? AND entity_id = ? ORDER BY at, id`)
    .bind(type, id)
    .all<{ action: string; details_json: string | null }>()
    .then((r) => r.results);
const projectRow = (id: string) =>
  env.DB.prepare(`SELECT * FROM projects WHERE id = ?`).bind(id).first<Record<string, unknown>>();
const fileRows = (projectId: string) =>
  env.DB.prepare(`SELECT * FROM project_files WHERE project_id = ?`)
    .bind(projectId)
    .all<Record<string, string | number>>()
    .then((r) => r.results);

async function newClient(t: ReturnType<typeof testApp>, name = `Client ${++n}`) {
  const res = await t.post('/clients', { name, address: 'Pokhara' });
  return res.headers.get('location')?.split('/').pop() ?? '';
}

function project(clientId: string, fields: Record<string, string> = {}) {
  return {
    client_id: clientId,
    name: `Website ${++n}`,
    status: 'active',
    start_date: '2025-09-21',
    end_date: '2026-09-20',
    notes: '',
    ...fields,
  };
}

async function setup(files: FileStore = memoryFileStore()) {
  const t = testApp({ files });
  const clientId = await newClient(t);
  const res = await t.post('/projects', project(clientId));
  expect(res.status).toBe(303);
  const projectId = res.headers.get('location')?.split('/').pop() ?? '';
  return { ...t, clientId, projectId };
}

const PDF = (size = 64) => {
  const b = new Uint8Array(size).fill(0x20);
  b.set(new TextEncoder().encode('%PDF-1.7\n'));
  return b;
};

function upload(
  t: { request: ReturnType<typeof testApp>['request'] },
  projectId: string,
  name: string,
  body: Uint8Array,
  type = 'application/pdf',
) {
  return t.request(`/projects/${projectId}/files?name=${encodeURIComponent(name)}`, {
    method: 'PUT',
    body,
    headers: { 'content-type': type, 'content-length': String(body.length) },
  });
}

describe('projects', () => {
  it('creates a project for a client, audits it and lists it on the client and project pages', async () => {
    const t = testApp();
    const clientId = await newClient(t, 'Hotel Niwas Projects');
    const res = await t.post('/projects', project(clientId, { name: 'Hotel Niwas website' }));
    expect(res.status).toBe(303);
    const id = res.headers.get('location')?.split('/').pop() ?? '';
    expect(await projectRow(id)).toMatchObject({ client_id: clientId, status: 'active', start_date: '2025-09-21' });
    expect(await audits('project', id)).toMatchObject([{ action: 'create' }]);
    expect(await (await t.request(`/projects/${id}`)).text()).toContain('Hotel Niwas Projects');
    expect(await (await t.request(`/clients/${clientId}`)).text()).toContain('Hotel Niwas website');
  });

  it('rejects invalid input: missing name, bad status, end before start, unknown or archived client', async () => {
    const t = testApp();
    const clientId = await newClient(t);
    const before = await env.DB.prepare(`SELECT count(*) AS c FROM projects`).first();
    const res = await t.post(
      '/projects',
      project(clientId, { name: '', status: 'nope', start_date: '2026-01-10', end_date: '2026-01-09' }),
    );
    expect(res.status).toBe(422);
    const html = await res.text();
    expect(html).toContain('Name is required');
    expect(html).toContain('Status');
    expect(html).toContain('on or after the start date');
    expect((await t.post('/projects', project('no-such-client'))).status).toBe(422);
    await t.post(`/clients/${clientId}/archive`, {});
    const archived = await t.post('/projects', project(clientId));
    expect(archived.status).toBe(422);
    expect(await archived.text()).toContain('archived');
    expect(await env.DB.prepare(`SELECT count(*) AS c FROM projects`).first()).toEqual(before);
  });

  it('does not offer archived clients in the project form, and preselects ?client=', async () => {
    const t = testApp();
    const active = await newClient(t, 'Picker Active');
    const archived = await newClient(t, 'Picker Archived');
    await t.post(`/clients/${archived}/archive`, {});
    const html = await (await t.request(`/projects/new?client=${active}`)).text();
    expect(html).toContain('Picker Active');
    expect(html).not.toContain('Picker Archived');
    expect(html).toMatch(new RegExp(`<option value="${active}" selected`));
  });

  it('filters by client and status, with an HTMX partial', async () => {
    const t = testApp();
    const a = await newClient(t, 'Filter A');
    const b = await newClient(t, 'Filter B');
    await t.post('/projects', project(a, { name: 'A lead', status: 'lead' }));
    await t.post('/projects', project(a, { name: 'A done', status: 'done' }));
    await t.post('/projects', project(b, { name: 'B lead', status: 'lead' }));
    const byClient = await (await t.request(`/projects?client=${a}`)).text();
    expect(byClient).toContain('A lead');
    expect(byClient).toContain('A done');
    expect(byClient).not.toContain('B lead');
    const partial = await (await t.request(`/projects?client=${a}&status=lead`, { headers: HX })).text();
    expect(partial).toContain('A lead');
    expect(partial).not.toContain('A done');
    expect(partial).not.toContain('<html');
  });

  it('edits a project and audits only the changed fields', async () => {
    const { projectId, clientId, post } = await setup();
    const current = await projectRow(projectId);
    const res = await post(`/projects/${projectId}`, project(clientId, { name: String(current?.name), status: 'paused' }));
    expect(res.status).toBe(303);
    expect(await projectRow(projectId)).toMatchObject({ status: 'paused' });
    const edits = (await audits('project', projectId)).filter((a) => a.action === 'update');
    expect(Object.keys(JSON.parse(edits[0]?.details_json ?? '{}'))).toEqual(['status']);
  });

  it('returns 404 for an unknown project', async () => {
    expect((await testApp().request('/projects/nope')).status).toBe(404);
  });
});

describe('project files', () => {
  it('uploads a file up to 25 MB as a raw PUT body, stores it under the project key, and audits it', async () => {
    const store = memoryFileStore();
    const t = await setup(store);
    const res = await upload(t, t.projectId, '../Quote v2.pdf', PDF(MAX_UPLOAD_BYTES));
    expect(res.status).toBe(201);
    const [row] = await fileRows(t.projectId);
    expect(row).toMatchObject({ filename: 'Quote v2.pdf', content_type: 'application/pdf', size_bytes: MAX_UPLOAD_BYTES });
    expect(String(row?.object_key)).toMatch(new RegExp(`^projects/${t.projectId}/[0-9A-Z]{26}-quote-v2\\.pdf$`));
    expect(store.keys()).toContain(row?.object_key);
    expect(await audits('project_file', String(row?.id))).toMatchObject([{ action: 'upload' }]);
    expect(await (await t.request(`/projects/${t.projectId}`)).text()).toContain('Quote v2.pdf');
  });

  it('rejects 25 MB + 1 byte, disallowed types and mismatched contents with a clear message, storing nothing', async () => {
    const store = memoryFileStore();
    const t = await setup(store);
    const big = await upload(t, t.projectId, 'big.pdf', PDF(MAX_UPLOAD_BYTES + 1));
    expect(big.status).toBe(413);
    expect(await big.text()).toMatch(/larger than 25 MB/);
    const exe = await upload(t, t.projectId, 'setup.exe', PDF(), 'application/octet-stream');
    expect(exe.status).toBe(415);
    expect(await exe.text()).toMatch(/not allowed/);
    const fake = await upload(t, t.projectId, 'photo.png', PDF(), 'image/png');
    expect(fake.status).toBe(415);
    expect(await fileRows(t.projectId)).toEqual([]);
    expect(store.keys()).toEqual([]);
  });

  it('requires a Content-Length and a file name', async () => {
    const t = await setup();
    const body = new ReadableStream({
      start(c) {
        c.enqueue(PDF());
        c.close();
      },
    });
    const noLength = await t.request(`/projects/${t.projectId}/files?name=a.pdf`, {
      method: 'PUT',
      body,
      duplex: 'half',
    } as RequestInit);
    expect(noLength.status).toBe(411);
    const noName = await upload(t, t.projectId, '', PDF());
    expect(noName.status).toBe(400);
  });

  it('blocks cross-site uploads', async () => {
    const t = await setup();
    const res = await t.request(`/projects/${t.projectId}/files?name=a.pdf`, {
      method: 'PUT',
      body: PDF(),
      headers: { origin: 'https://evil.example', 'content-length': '64' },
    });
    expect(res.status).toBe(403);
  });

  it('downloads only through the app, as an attachment with the original name', async () => {
    const t = await setup();
    const bytes = PDF(100);
    await upload(t, t.projectId, 'प्रस्ताव "final".pdf', bytes);
    const [row] = await fileRows(t.projectId);
    const res = await t.request(`/files/${row?.id}`);
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toBe('application/pdf');
    const cd = res.headers.get('content-disposition') ?? '';
    expect(cd).toMatch(/^attachment;/);
    expect(cd).toContain(`filename*=UTF-8''${encodeURIComponent('प्रस्ताव final.pdf')}`);
    expect(new Uint8Array(await res.arrayBuffer())).toEqual(bytes);
    expect((await t.request('/files/nope')).status).toBe(404);
  });

  it('deletes the stored object and the row, and audits it', async () => {
    const store = memoryFileStore();
    const t = await setup(store);
    await upload(t, t.projectId, 'a.pdf', PDF());
    const [row] = await fileRows(t.projectId);
    const res = await t.post(`/files/${row?.id}/delete`, {});
    expect(res.status).toBe(303);
    expect(await fileRows(t.projectId)).toEqual([]);
    expect(store.keys()).toEqual([]);
    expect((await audits('project_file', String(row?.id))).map((a) => a.action)).toEqual(['upload', 'delete']);
  });

  it('reports storage outages clearly and keeps the database consistent', async () => {
    const working = memoryFileStore();
    let down = false;
    const flaky: FileStore = {
      put: (...a) => (down ? Promise.reject(new Error('connect ECONNREFUSED')) : working.put(...a)),
      get: (...a) => (down ? Promise.reject(new Error('connect ECONNREFUSED')) : working.get(...a)),
      delete: (...a) => (down ? Promise.reject(new Error('connect ECONNREFUSED')) : working.delete(...a)),
    };
    const t = await setup(flaky);
    await upload(t, t.projectId, 'keep.pdf', PDF());
    down = true;
    const failedUpload = await upload(t, t.projectId, 'new.pdf', PDF());
    expect(failedUpload.status).toBe(502);
    expect(await failedUpload.text()).toMatch(/storage is unreachable/i);
    const [row] = await fileRows(t.projectId);
    const failedDelete = await t.post(`/files/${row?.id}/delete`, {});
    expect(failedDelete.status).toBe(502);
    expect((await fileRows(t.projectId)).map((r) => r.filename)).toEqual(['keep.pdf']);
    expect((await t.request(`/files/${row?.id}`)).status).toBe(502);
  });
});

/** The markup of one project's folder on the projects page. */
function folderOf(html: string, projectId: string) {
  const start = html.indexOf(`data-folder="${projectId}"`);
  expect(start).toBeGreaterThan(-1);
  return html.slice(start, html.indexOf('</li>', start));
}

describe('projects as folders', () => {
  it('shows each project as a folder with its client, file count and proforma count; the table is one view away', async () => {
    const t = await setup();
    await upload(t, t.projectId, 'Brief.pdf', PDF());
    await upload(t, t.projectId, 'Quote.pdf', PDF());
    for (const id of [await newDraft(t, t.clientId), await newDraft(t, t.clientId)])
      await env.DB.prepare('UPDATE invoices SET project_id = ? WHERE id = ?').bind(t.projectId, id).run();
    const html = await (await t.request('/projects')).text();
    const folder = folderOf(html, t.projectId);
    expect(folder).toMatch(/data-count="files">2</);
    expect(folder).toMatch(/data-count="proformas">2</);
    expect(folder).toContain('class="client-avatar');
    expect(folder).toContain(`href="/projects/${t.projectId}"`);
    expect(html).not.toContain('<table');
    const table = await (await t.request('/projects?view=table')).text();
    expect(table).toContain('<table');
    expect(table).toContain(`href="/projects/${t.projectId}"`);
  });

  it('filters the folders with an HTMX partial, and the table view with rows', async () => {
    const t = testApp();
    const a = await newClient(t, 'Folder A');
    await t.post('/projects', project(a, { name: 'A lead', status: 'lead' }));
    await t.post('/projects', project(a, { name: 'A done', status: 'done' }));
    const folders = await (await t.request(`/projects?client=${a}&status=lead`, { headers: HX })).text();
    expect(folders).toContain('class="folders"');
    expect(folders).toContain('A lead');
    expect(folders).not.toContain('A done');
    const rows = await (await t.request(`/projects?client=${a}&status=lead&view=table`, { headers: HX })).text();
    expect(rows).toContain('<tbody');
    expect(rows).toContain('A lead');
  });
});

describe("a project folder's files", () => {
  it('lists them as a directory: a type badge, the name as the download link, then size, time and who', async () => {
    const t = await setup();
    await upload(t, t.projectId, 'Brand guide.pdf', PDF());
    const html = await (await t.request(`/projects/${t.projectId}`)).text();
    expect(html).toContain('class="directory-list"');
    expect(html).toMatch(/class="file-badge file-badge--pdf"[^>]*>PDF</);
    expect(html).toMatch(/<a href="\/files\/[0-9A-Z]{26}"[^>]*>Brand guide\.pdf<\/a>/);
    expect(html).toMatch(/1 file\b/);
  });
});
