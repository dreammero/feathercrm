// Project files: raw PUT uploads streamed to object storage, downloads and deletes through the app only (PLAN.md §11, §12).
import { eq } from 'drizzle-orm';
import { Hono, type Context } from 'hono';
import { auditEntry } from '../audit.ts';
import { filesOf, getFile, getProject, type ProjectFile } from '../db/repo/projects.ts';
import { projectFiles } from '../db/schema.ts';
import { formatTimestampNpt } from '../domain/clock.ts';
import { ulid } from '../domain/ids.ts';
import { ACCEPT, ALLOWED_EXTENSIONS, checkUpload, cleanFilename, keySlug, UploadError } from '../domain/uploads.ts';
import { fragment, isHtmx, render } from '../views/layout.tsx';
import { Notice } from '../views/ui.tsx';
import type { AppEnv } from './env.ts';

type Ctx = Context<AppEnv>;

const STORAGE_DOWN = 'File storage is unreachable right now, so nothing was changed. Please try again in a few minutes.';

function formatSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

/** RFC 6266 attachment header: ASCII fallback plus the exact UTF-8 name. */
function attachment(filename: string): string {
  const fallback = filename.replace(/[^\x20-\x7e]/g, '_').replace(/["\\]/g, '');
  const encoded = encodeURIComponent(filename).replace(/['()*]/g, (ch) => `%${ch.charCodeAt(0).toString(16).toUpperCase()}`);
  return `attachment; filename="${fallback}"; filename*=UTF-8''${encoded}`;
}

/** The badge colour of a file by its extension: documents, sheets, pictures, archives. */
const FILE_KINDS: Record<string, string> = {
  pdf: 'pdf',
  png: 'image',
  jpg: 'image',
  jpeg: 'image',
  webp: 'image',
  gif: 'image',
  csv: 'sheet',
  xlsx: 'sheet',
  ods: 'sheet',
  docx: 'doc',
  odt: 'doc',
  txt: 'doc',
  pptx: 'slides',
  zip: 'archive',
};

function FileBadge(p: { filename: string }) {
  const ext = p.filename.includes('.') ? (p.filename.split('.').pop() ?? '').toLowerCase() : '';
  return (
    <span class={`file-badge file-badge--${FILE_KINDS[ext] ?? 'other'}`} aria-hidden="true">
      {ext.slice(0, 4).toUpperCase() || 'FILE'}
    </span>
  );
}

/** A project's folder: its files as a directory listing, newest first, then the upload form. */
export function FilesSection(p: { projectId: string; rows: ProjectFile[]; error?: string }) {
  const total = p.rows.reduce((sum, f) => sum + f.sizeBytes, 0);
  return (
    <section id="files" class="directory">
      <header class="directory-head">
        <h2>Files</h2>
        {p.rows.length > 0 && (
          <span class="directory-count">
            {p.rows.length} {p.rows.length === 1 ? 'file' : 'files'}, {formatSize(total)}
          </span>
        )}
      </header>
      {p.error && <Notice kind="error">{p.error}</Notice>}
      {p.rows.length ? (
        <ul class="directory-list">
          {p.rows.map((f) => (
            <li class="directory-item">
              <FileBadge filename={f.filename} />
              <span class="directory-main">
                <a href={`/files/${f.id}`} class="directory-name">
                  {f.filename}
                </a>
                <small>
                  {formatSize(f.sizeBytes)} · {formatTimestampNpt(f.createdAt)} · {f.uploadedBy}
                </small>
              </span>
              <form
                method="post"
                action={`/files/${f.id}/delete`}
                hx-post={`/files/${f.id}/delete`}
                hx-target="#files"
                hx-swap="outerHTML"
                hx-confirm={`Delete ${f.filename}? This cannot be undone.`}
              >
                <button type="submit" class="link-button">
                  Delete
                </button>
              </form>
            </li>
          ))}
        </ul>
      ) : (
        <p class="panel-empty">No files yet. Briefs, contracts and designs for this project go here.</p>
      )}
      <form class="upload" data-upload={`/projects/${p.projectId}/files`}>
        <label>
          Add files
          <input type="file" name="file" multiple required accept={ACCEPT} aria-describedby="upload-hint" />
          <small id="upload-hint">At most 25 MB each. Allowed: {ALLOWED_EXTENSIONS.join(', ')}.</small>
        </label>
        <progress value="0" max="100" hidden />
        <p class="upload-status" role="status" aria-live="polite"></p>
        <button type="submit" class="secondary">
          Upload
        </button>
        <noscript>
          <p>Uploading needs JavaScript.</p>
        </noscript>
      </form>
    </section>
  );
}

async function filesFragment(c: Ctx, projectId: string, error?: string, status: 200 | 502 = 200) {
  const rows = await filesOf(c.get('deps').db, projectId);
  return fragment(c, <FilesSection projectId={projectId} rows={rows} error={error} />, status);
}

function storageDownPage(c: Ctx, projectId: string) {
  return render(
    c,
    'File storage unavailable',
    <>
      <h1>File storage unavailable</h1>
      <p>{STORAGE_DOWN}</p>
      <p>
        <a href={`/projects/${projectId}#files`}>Back to the project</a>
      </p>
    </>,
    502,
  );
}

export const fileRoutes = new Hono<AppEnv>()
  .get('/projects/:id/files', async (c) => {
    const project = await getProject(c.get('deps').db, c.req.param('id'));
    if (!project) return c.notFound();
    return filesFragment(c, project.id);
  })
  .put('/projects/:id/files', async (c) => {
    const deps = c.get('deps');
    const project = await getProject(deps.db, c.req.param('id'));
    if (!project) return c.text('Project not found.', 404);
    const filename = cleanFilename(c.req.query('name') ?? '');
    if (!filename) return c.text('The file needs a name.', 400);
    const length = c.req.header('content-length') ?? '';
    if (!/^\d+$/.test(length)) return c.text('The upload needs a Content-Length header.', 411);
    const body = c.req.raw.body;
    if (!body) return c.text('The file is empty.', 400);

    let checked;
    try {
      checked = await checkUpload({ filename, length: Number(length), body });
    } catch (e) {
      if (e instanceof UploadError) return c.text(e.message, e.status);
      throw e;
    }

    const id = ulid();
    const key = `projects/${project.id}/${id}-${keySlug(filename)}`;
    try {
      await deps.files.put(key, checked.stream, { contentType: checked.contentType, length: Number(length) });
    } catch (e) {
      if (e instanceof UploadError) return c.text(e.message, e.status);
      console.error('upload failed', key, e);
      return c.text(STORAGE_DOWN, 502);
    }

    const now = deps.clock.now().toISOString();
    const user = c.get('user').email;
    try {
      await deps.db.batch([
        deps.db.insert(projectFiles).values({
          id,
          projectId: project.id,
          objectKey: key,
          filename,
          contentType: checked.contentType,
          sizeBytes: Number(length),
          uploadedBy: user,
          createdAt: now,
          updatedAt: now,
        }),
        auditEntry(deps, user, 'project_file', id, 'upload', { project_id: project.id, filename, size_bytes: Number(length) }),
      ]);
    } catch (e) {
      await deps.files.delete(key).catch(() => undefined); // no row points at it: remove the orphan
      throw e;
    }
    return c.text(`Uploaded ${filename}.`, 201);
  })
  .get('/files/:id', async (c) => {
    const deps = c.get('deps');
    const file = await getFile(deps.db, c.req.param('id'));
    if (!file) return c.notFound();
    let stored;
    try {
      stored = await deps.files.get(file.objectKey);
    } catch (e) {
      console.error('download failed', file.objectKey, e);
      return storageDownPage(c, file.projectId);
    }
    if (!stored) return render(c, 'File missing', <p class="notice error">This file is missing from storage.</p>, 404);
    const headers: Record<string, string> = {
      'content-type': file.contentType,
      'content-disposition': attachment(file.filename),
      'cache-control': 'private, no-store',
    };
    if (stored.size > 0) headers['content-length'] = String(stored.size);
    return c.body(stored.body, 200, headers);
  })
  .post('/files/:id/delete', async (c) => {
    const deps = c.get('deps');
    const file = await getFile(deps.db, c.req.param('id'));
    if (!file) return c.notFound();
    // Object first: if storage is down nothing changes; a retry after a half-done delete finds no object and still succeeds.
    try {
      await deps.files.delete(file.objectKey);
    } catch (e) {
      console.error('delete failed', file.objectKey, e);
      return isHtmx(c) ? filesFragment(c, file.projectId, STORAGE_DOWN, 502) : storageDownPage(c, file.projectId);
    }
    await deps.db.batch([
      deps.db.delete(projectFiles).where(eq(projectFiles.id, file.id)),
      auditEntry(deps, c.get('user').email, 'project_file', file.id, 'delete', {
        project_id: file.projectId,
        filename: file.filename,
      }),
    ]);
    return isHtmx(c) ? filesFragment(c, file.projectId) : c.redirect(`/projects/${file.projectId}#files`, 303);
  });
