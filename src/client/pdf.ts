// Proforma PDFs in the browser (the Workers Free CPU limit rules out server rendering; PLAN.md §9).
// Preview: save the draft, render it with a DRAFT watermark, open it. Issued: render once and PUT it to the server.
import type { DocumentSnapshot } from '../domain/document.ts';
import { renderProforma, type FontFiles } from '../pdf/render.ts';

let fonts: Promise<FontFiles> | null = null;

function loadFonts(): Promise<FontFiles> {
  fonts ??= Promise.all(
    ['400-normal', '700-normal', '400-italic', '700-italic'].map(async (name) => {
      const res = await fetch(`/fonts/arimo-${name}.ttf`);
      if (!res.ok) throw new Error(`Font ${name}: HTTP ${res.status}`);
      return new Uint8Array(await res.arrayBuffer());
    }),
  ).then(([regular, bold, italic, boldItalic]) => {
    if (!regular || !bold || !italic || !boldItalic) throw new Error('Fonts missing');
    return { regular, bold, italic, boldItalic };
  });
  return fonts;
}

async function renderFrom(documentUrl: string): Promise<Uint8Array> {
  const res = await fetch(documentUrl, { cache: 'no-store' });
  if (!res.ok) throw new Error(`Could not load the proforma (HTTP ${res.status}).`);
  const doc = (await res.json()) as DocumentSnapshot;
  let logo: { bytes: Uint8Array; kind: 'png' | 'jpg' } | undefined;
  if (doc.logoUrl) {
    const img = await fetch(doc.logoUrl);
    if (img.ok)
      logo = {
        bytes: new Uint8Array(await img.arrayBuffer()),
        kind: img.headers.get('content-type')?.includes('png') ? 'png' : 'jpg',
      };
  }
  return renderProforma(doc, { fontMode: 'embedded', fonts: await loadFonts(), logo });
}

const pdfBlob = (bytes: Uint8Array) => new Blob([bytes.slice().buffer], { type: 'application/pdf' });
const blobUrl = (bytes: Uint8Array) => URL.createObjectURL(pdfBlob(bytes));

async function preview(button: HTMLButtonElement) {
  const form = button.closest('form');
  const status = form?.querySelector<HTMLElement>('.pdf-status');
  if (!form || !status) return;
  const win = window.open('', '_blank'); // opened now, while the click still counts, so it is not blocked
  status.textContent = 'Saving the draft and rendering the preview…';
  try {
    const body = new URLSearchParams([...new FormData(form)].map(([k, v]) => [k, String(v)]));
    const saved = await fetch(form.action, { method: 'POST', body });
    if (!saved.ok) {
      win?.close();
      form.submit(); // shows the validation messages
      return;
    }
    const url = blobUrl(await renderFrom(button.dataset.pdfPreview ?? ''));
    if (win) {
      win.location.href = url;
      status.textContent = 'Preview opened in a new tab. The draft was saved.';
    } else {
      status.textContent = '';
      const link = Object.assign(document.createElement('a'), { href: url, target: '_blank', textContent: 'Open the preview' });
      status.append(link);
    }
  } catch (e) {
    win?.close();
    status.textContent = `The preview failed: ${e instanceof Error ? e.message : String(e)}`;
  }
}

async function generate(box: HTMLElement) {
  const id = box.dataset.pdfGenerate ?? '';
  const message = box.querySelector<HTMLElement>('[data-pdf-message]');
  const retry = box.querySelector<HTMLButtonElement>('[data-pdf-retry]');
  const say = (text: string) => message && (message.textContent = text);
  say('Creating the PDF…');
  if (retry) retry.hidden = true;
  try {
    const bytes = await renderFrom(`/invoices/${id}/document.json`);
    const res = await fetch(`/invoices/${id}/pdf`, { method: 'PUT', body: pdfBlob(bytes) });
    if (!res.ok) throw new Error(await res.text());
    location.reload();
  } catch (e) {
    say(`The PDF could not be stored: ${e instanceof Error ? e.message : String(e)}`);
    if (retry) retry.hidden = false;
  }
}

document.addEventListener('click', (e) => {
  const target = e.target instanceof Element ? e.target : null;
  const previewButton = target?.closest<HTMLButtonElement>('[data-pdf-preview]');
  if (previewButton) void preview(previewButton);
  const retry = target?.closest<HTMLElement>('[data-pdf-generate]');
  if (retry && target?.closest('[data-pdf-retry]')) void generate(retry);
});

for (const box of document.querySelectorAll<HTMLElement>('[data-pdf-generate]')) void generate(box);
