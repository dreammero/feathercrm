// Upload rules (PLAN.md §12): a size limit, an extension allow-list, contents that match the extension.
// Project files allow 25 MB of documents and images; client logos 1 MB of PNG or JPEG.
// The body is checked as a stream: only the first bytes are inspected, the rest passes through uncopied.

export const MAX_UPLOAD_BYTES = 25 * 1024 * 1024;
export const MAX_LOGO_BYTES = 1024 * 1024;

export const STORAGE_DOWN = 'File storage is unreachable right now, so nothing was changed. Please try again in a few minutes.';
const MAX_NAME = 120;
const HEAD_BYTES = 16;

type Signature = 'pdf' | 'png' | 'jpeg' | 'webp' | 'gif' | 'zip' | 'text';

interface FileType {
  contentType: string;
  signature: Signature;
  label: string;
}

const TYPES: Record<string, FileType> = {
  pdf: { contentType: 'application/pdf', signature: 'pdf', label: 'a PDF' },
  png: { contentType: 'image/png', signature: 'png', label: 'a PNG image' },
  jpg: { contentType: 'image/jpeg', signature: 'jpeg', label: 'a JPEG image' },
  jpeg: { contentType: 'image/jpeg', signature: 'jpeg', label: 'a JPEG image' },
  webp: { contentType: 'image/webp', signature: 'webp', label: 'a WebP image' },
  gif: { contentType: 'image/gif', signature: 'gif', label: 'a GIF image' },
  txt: { contentType: 'text/plain; charset=utf-8', signature: 'text', label: 'a text file' },
  csv: { contentType: 'text/csv', signature: 'text', label: 'a CSV file' },
  docx: {
    contentType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    signature: 'zip',
    label: 'a Word document',
  },
  xlsx: {
    contentType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    signature: 'zip',
    label: 'an Excel workbook',
  },
  pptx: {
    contentType: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
    signature: 'zip',
    label: 'a PowerPoint file',
  },
  odt: { contentType: 'application/vnd.oasis.opendocument.text', signature: 'zip', label: 'an OpenDocument text' },
  ods: { contentType: 'application/vnd.oasis.opendocument.spreadsheet', signature: 'zip', label: 'an OpenDocument spreadsheet' },
  zip: { contentType: 'application/zip', signature: 'zip', label: 'a ZIP archive' },
};

export interface UploadRules {
  types: Record<string, FileType>;
  maxBytes: number;
  /** What the upload is called in messages: "The file is larger than 25 MB." */
  noun: string;
}

function rules(extensions: string[], maxBytes: number, noun: string): UploadRules {
  return { types: Object.fromEntries(extensions.map((e) => [e, TYPES[e] as FileType])), maxBytes, noun };
}

export const PROJECT_FILES = rules(Object.keys(TYPES), MAX_UPLOAD_BYTES, 'file');
export const CLIENT_LOGOS = rules(['png', 'jpg', 'jpeg'], MAX_LOGO_BYTES, 'logo');

export const ALLOWED_EXTENSIONS = Object.keys(PROJECT_FILES.types);

/** For the file input's `accept` attribute. */
export function acceptOf(r: UploadRules): string {
  return Object.keys(r.types)
    .map((e) => `.${e}`)
    .join(',');
}
export const ACCEPT = acceptOf(PROJECT_FILES);

export class UploadError extends Error {
  constructor(
    readonly status: 400 | 411 | 413 | 415,
    message: string,
  ) {
    super(message);
  }
}

const startsWith = (head: Uint8Array, bytes: number[], at = 0) => bytes.every((b, i) => head[at + i] === b);
const ascii = (s: string) => [...s].map((ch) => ch.charCodeAt(0));

function signatureMatches(sig: Signature, head: Uint8Array): boolean {
  switch (sig) {
    case 'pdf':
      return startsWith(head, ascii('%PDF-'));
    case 'png':
      return startsWith(head, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    case 'jpeg':
      return startsWith(head, [0xff, 0xd8, 0xff]);
    case 'webp':
      return startsWith(head, ascii('RIFF')) && startsWith(head, ascii('WEBP'), 8);
    case 'gif':
      return startsWith(head, ascii('GIF87a')) || startsWith(head, ascii('GIF89a'));
    case 'zip':
      return startsWith(head, [0x50, 0x4b, 0x03, 0x04]) || startsWith(head, [0x50, 0x4b, 0x05, 0x06]);
    case 'text':
      return isText(head);
  }
}

/** UTF-8 without NUL bytes (a multi-byte character cut at the end of the sample is fine). */
function isText(sample: Uint8Array): boolean {
  if (sample.includes(0)) return false;
  try {
    new TextDecoder('utf-8', { fatal: true, ignoreBOM: false }).decode(sample, { stream: true });
    return true;
  } catch {
    return false;
  }
}

function extensionOf(name: string): string {
  const dot = name.lastIndexOf('.');
  return dot > 0 ? name.slice(dot + 1).toLowerCase() : '';
}

/** Display name: last path segment, no control or reserved characters, at most 120 characters. Null if nothing is left. */
export function cleanFilename(raw: string): string | null {
  const last = raw.split(/[/\\]/).pop() ?? '';
  // eslint-disable-next-line no-control-regex -- stripping control characters is the point
  const unsafe = /[\u0000-\u001f\u007f<>:"|?*]/g;
  const cleaned = last.normalize('NFC').replace(unsafe, '').replace(/\s+/g, ' ');
  const trimmed = cleaned.replace(/^[\s.]+|[\s.]+$/g, '');
  if (!trimmed) return null;
  if (trimmed.length <= MAX_NAME) return trimmed;
  const ext = extensionOf(trimmed);
  const keep = MAX_NAME - (ext ? ext.length + 1 : 0);
  return ext ? `${trimmed.slice(0, keep).trimEnd()}.${ext}` : trimmed.slice(0, MAX_NAME);
}

/** ASCII slug for the object key, e.g. "Quote (v2).PDF" → "quote-v2.pdf". */
export function keySlug(name: string): string {
  const ext = extensionOf(name);
  const base = ext ? name.slice(0, -(ext.length + 1)) : name;
  const slug = (s: string) =>
    s
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 60);
  const b = slug(base) || 'file';
  return ext ? `${b}.${slug(ext)}` : b;
}

export interface CheckedUpload {
  contentType: string;
  /** The same bytes; errors if the body turns out longer or shorter than the declared length. */
  stream: ReadableStream<Uint8Array>;
}

/**
 * Validates an upload before anything is stored: name and declared length first (nothing read),
 * then the first bytes against the extension's signature.
 */
export async function checkUpload(
  input: { filename: string; length: number; body: ReadableStream<Uint8Array> },
  r: UploadRules = PROJECT_FILES,
): Promise<CheckedUpload> {
  const type = r.types[extensionOf(input.filename)];
  if (!type) throw new UploadError(415, `This file type is not allowed. Allowed: ${Object.keys(r.types).join(', ')}.`);
  if (input.length > r.maxBytes) throw new UploadError(413, `The ${r.noun} is larger than ${r.maxBytes / (1024 * 1024)} MB.`);
  if (input.length <= 0) throw new UploadError(400, `The ${r.noun} is empty.`);

  const reader = input.body.getReader();
  const pending: Uint8Array[] = [];
  let seen = 0;
  while (seen < Math.min(HEAD_BYTES, input.length)) {
    const { done, value } = await reader.read();
    if (done) break;
    pending.push(value);
    seen += value.length;
  }
  const head = concat(pending, Math.min(seen, 4096));
  if (!signatureMatches(type.signature, head)) {
    // Answering after reading only part of an upload drops the connection (wrangler's proxy, some browsers),
    // so the client never sees the message. Discard the rest first: at most 25 MB, checked above.
    for (let r = await reader.read(); !r.done; r = await reader.read()) {
      /* discard */
    }
    throw new UploadError(
      415,
      `This file does not look like ${type.label}, although its name ends in .${extensionOf(input.filename)}.`,
    );
  }

  let total = 0;
  const mismatch = () => new UploadError(400, `The upload is not the declared ${input.length} bytes long.`);
  const stream = new ReadableStream<Uint8Array>({
    async pull(controller) {
      const next = pending.shift() ?? (await reader.read()).value;
      if (!next) {
        if (total !== input.length) controller.error(mismatch());
        else controller.close();
        return;
      }
      total += next.length;
      if (total > input.length) {
        await reader.cancel().catch(() => undefined);
        controller.error(mismatch());
        return;
      }
      controller.enqueue(next);
    },
    cancel: (reason) => reader.cancel(reason),
  });
  return { contentType: type.contentType, stream };
}

function concat(chunks: Uint8Array[], max: number): Uint8Array {
  const out = new Uint8Array(max);
  let at = 0;
  for (const c of chunks) {
    if (at >= max) break;
    const part = c.subarray(0, max - at);
    out.set(part, at);
    at += part.length;
  }
  return out;
}
