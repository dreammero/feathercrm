import { describe, expect, it } from 'vitest';
import { checkUpload, cleanFilename, keySlug, MAX_UPLOAD_BYTES, UploadError } from '../src/domain/uploads.ts';

const enc = new TextEncoder();
const PDF = enc.encode('%PDF-1.7\n%âãÏÓ\n1 0 obj\n');
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13]);
const ZIP = new Uint8Array([0x50, 0x4b, 0x03, 0x04, 20, 0, 0, 0, 8, 0, 0, 0]);

function streamOf(...chunks: Uint8Array[]) {
  return new ReadableStream<Uint8Array>({
    start(c) {
      for (const chunk of chunks) c.enqueue(chunk);
      c.close();
    },
  });
}

const bytesOf = async (s: ReadableStream<Uint8Array>) => new Uint8Array(await new Response(s).arrayBuffer());

async function rejection(p: Promise<unknown>): Promise<UploadError> {
  const err = await p.then(
    () => null,
    (e: unknown) => e,
  );
  expect(err).toBeInstanceOf(UploadError);
  return err as UploadError;
}

describe('filenames', () => {
  it('keeps only the last path segment and strips unsafe characters', () => {
    expect(cleanFilename('../../etc/passwd.pdf')).toBe('passwd.pdf');
    expect(cleanFilename('C:\\Users\\ram\\Quote.pdf')).toBe('Quote.pdf');
    expect(cleanFilename('bad\u0000name\u001f<>:"|?*.pdf')).toBe('badname.pdf');
    expect(cleanFilename('  ..hidden. ')).toBe('hidden');
    expect(cleanFilename('...')).toBeNull();
    expect(cleanFilename('')).toBeNull();
  });

  it('keeps Unicode names and shortens long ones without losing the extension', () => {
    expect(cleanFilename('प्रस्ताव 2082.pdf')).toBe('प्रस्ताव 2082.pdf');
    const long = cleanFilename(`${'a'.repeat(300)}.xlsx`) ?? '';
    expect(long.length).toBeLessThanOrEqual(120);
    expect(long.endsWith('.xlsx')).toBe(true);
  });

  it('makes an ASCII slug for object keys', () => {
    expect(keySlug('Hotel Niwas Quote (v2).PDF')).toBe('hotel-niwas-quote-v2.pdf');
    expect(keySlug('प्रस्ताव.pdf')).toBe('file.pdf');
  });
});

describe('checkUpload', () => {
  it('accepts allowed types whose contents match, and passes the bytes through unchanged', async () => {
    const rest = new Uint8Array(1000).fill(7);
    const { stream, contentType } = await checkUpload({
      filename: 'q.pdf',
      length: PDF.length + rest.length,
      body: streamOf(PDF, rest),
    });
    expect(contentType).toBe('application/pdf');
    const out = await bytesOf(stream);
    expect(out.length).toBe(PDF.length + rest.length);
    expect(out.slice(0, 5)).toEqual(PDF.slice(0, 5));
  });

  it('reads the signature even when it arrives split across chunks', async () => {
    const { stream } = await checkUpload({
      filename: 'a.png',
      length: PNG.length,
      body: streamOf(PNG.slice(0, 3), PNG.slice(3)),
    });
    expect(await bytesOf(stream)).toEqual(PNG);
  });

  it('accepts office documents as zip containers, and plain text/CSV', async () => {
    for (const name of ['a.docx', 'a.xlsx', 'a.pptx', 'a.odt', 'a.ods', 'a.zip'])
      await expect(checkUpload({ filename: name, length: ZIP.length, body: streamOf(ZIP) })).resolves.toBeTruthy();
    const csv = enc.encode('date,amount\n2082-06-28,17000.00\n');
    const res = await checkUpload({ filename: 'ledger.CSV', length: csv.length, body: streamOf(csv) });
    expect(res.contentType).toBe('text/csv');
  });

  it('rejects disallowed extensions', async () => {
    const err = await rejection(checkUpload({ filename: 'setup.exe', length: 10, body: streamOf(new Uint8Array(10)) }));
    expect(err.status).toBe(415);
    expect(err.message).toMatch(/not allowed/);
    await rejection(checkUpload({ filename: 'noextension', length: 10, body: streamOf(new Uint8Array(10)) }));
  });

  it('rejects contents that do not match the extension', async () => {
    const err = await rejection(checkUpload({ filename: 'q.pdf', length: PNG.length, body: streamOf(PNG) }));
    expect(err.status).toBe(415);
    expect(err.message).toMatch(/does not look like a PDF/i);
    const binary = new Uint8Array([0x41, 0x00, 0x42]);
    await rejection(checkUpload({ filename: 'notes.txt', length: binary.length, body: streamOf(binary) }));
  });

  it('enforces the size limit from the declared length before reading anything', async () => {
    let pulled = false;
    const body = new ReadableStream<Uint8Array>({ pull: () => void (pulled = true) }, { highWaterMark: 0 });
    const err = await rejection(checkUpload({ filename: 'big.pdf', length: MAX_UPLOAD_BYTES + 1, body }));
    expect(err.status).toBe(413);
    expect(err.message).toMatch(/25 MB/);
    expect(pulled).toBe(false);
    expect((await rejection(checkUpload({ filename: 'e.pdf', length: 0, body: streamOf() }))).message).toMatch(/empty/);
  });

  it('fails the stream when the body is longer or shorter than declared', async () => {
    const longer = await checkUpload({ filename: 'q.pdf', length: PDF.length, body: streamOf(PDF, new Uint8Array(5)) });
    await expect(bytesOf(longer.stream)).rejects.toThrow(/declared/);
    const shorter = await checkUpload({ filename: 'q.pdf', length: PDF.length + 5, body: streamOf(PDF) });
    await expect(bytesOf(shorter.stream)).rejects.toThrow(/declared/);
  });
});
