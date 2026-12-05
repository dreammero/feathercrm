// Browser glue for project file uploads: each file is sent as a raw PUT body (no multipart parsing on the server),
// with a progress bar, then the files section is refreshed through htmx. Bundled to public/upload.js.
declare const htmx: { ajax(verb: 'GET', path: string, ctx: { target: string; swap: string }): Promise<void> };

const MAX_BYTES = 25 * 1024 * 1024;

interface Reply {
  ok: boolean;
  text: string;
}

function put(url: string, file: File, onProgress: (percent: number) => void): Promise<Reply> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('PUT', url);
    xhr.setRequestHeader('content-type', file.type || 'application/octet-stream');
    xhr.upload.onprogress = (e) => {
      if (e.lengthComputable) onProgress(Math.round((e.loaded / e.total) * 100));
    };
    xhr.onload = () => resolve({ ok: xhr.status >= 200 && xhr.status < 300, text: xhr.responseText || `HTTP ${xhr.status}` });
    xhr.onerror = () => reject(new Error('network'));
    xhr.send(file);
  });
}

async function uploadAll(form: HTMLFormElement, url: string) {
  const input = form.querySelector<HTMLInputElement>('input[type=file]');
  const status = form.querySelector<HTMLElement>('.upload-status');
  const progress = form.querySelector<HTMLProgressElement>('progress');
  const button = form.querySelector<HTMLButtonElement>('button[type=submit]');
  const files = [...(input?.files ?? [])];
  if (!input || !status || !progress || !button || !files.length) return;

  button.disabled = true;
  button.setAttribute('aria-busy', 'true');
  const problems: string[] = [];
  let uploaded = 0;
  for (const [i, file] of files.entries()) {
    if (file.size > MAX_BYTES) {
      problems.push(`${file.name}: the file is larger than 25 MB.`);
      continue;
    }
    status.textContent = `Uploading ${file.name} (${i + 1} of ${files.length})…`;
    progress.hidden = false;
    progress.value = 0;
    try {
      const reply = await put(`${url}?name=${encodeURIComponent(file.name)}`, file, (p) => (progress.value = p));
      if (reply.ok) uploaded++;
      else problems.push(`${file.name}: ${reply.text}`);
    } catch {
      problems.push(`${file.name}: the connection failed. Please try again.`);
    }
  }

  if (uploaded) await htmx.ajax('GET', url, { target: '#files', swap: 'outerHTML' });
  // The section may have been replaced: report in whichever status line is on the page now.
  const target = document.querySelector<HTMLElement>('#files .upload-status') ?? status;
  const summary = uploaded ? [`Uploaded ${uploaded} ${uploaded === 1 ? 'file' : 'files'}.`] : [];
  target.textContent = [...summary, ...problems].join('\n');
  target.classList.toggle('field-error', problems.length > 0);
  const stale = document.querySelector<HTMLFormElement>('form[data-upload]');
  stale?.querySelector('progress')?.setAttribute('hidden', '');
  const again = stale?.querySelector<HTMLButtonElement>('button[type=submit]');
  if (again) {
    again.disabled = false;
    again.removeAttribute('aria-busy');
  }
}

document.addEventListener('submit', (e) => {
  const form = e.target;
  if (!(form instanceof HTMLFormElement) || !form.dataset.upload) return;
  e.preventDefault();
  void uploadAll(form, form.dataset.upload);
});
