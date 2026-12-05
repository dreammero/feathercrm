import { describe, expect, it } from 'vitest';
import { s3FileStore } from '../src/adapters/s3.ts';

type Handler = (req: Request) => Response | Promise<Response>;

function store(handler: Handler) {
  const seen: Request[] = [];
  const files = s3FileStore({
    endpoint: 'https://s3.example.com/',
    bucket: 'feather-crm',
    region: 'garage',
    accessKeyId: 'GKtestkey',
    secretAccessKey: 'secret',
    fetcher: async (input, init) => {
      const req = new Request(input, init);
      seen.push(req.clone());
      return handler(req);
    },
  });
  return { files, seen };
}

describe('S3 file store (Garage)', () => {
  it('signs a path-style PUT with an unsigned payload and the content type', async () => {
    const { files, seen } = store(() => new Response(null, { status: 200 }));
    const ok = await files.put('projects/p1/01J-my file.pdf', new Uint8Array([1, 2, 3]), { contentType: 'application/pdf' });
    expect(ok).toBe(true);
    const req = seen[0];
    if (!req) throw new Error('no request was sent');
    expect(req.method).toBe('PUT');
    expect(req.url).toBe('https://s3.example.com/feather-crm/projects/p1/01J-my%20file.pdf');
    expect(req.headers.get('authorization')).toMatch(/^AWS4-HMAC-SHA256 Credential=GKtestkey\/\d{8}\/garage\/s3\/aws4_request/);
    expect(req.headers.get('x-amz-content-sha256')).toBe('UNSIGNED-PAYLOAD');
    expect(req.headers.get('content-type')).toBe('application/pdf');
    expect(new Uint8Array(await req.arrayBuffer())).toEqual(new Uint8Array([1, 2, 3]));
  });

  it('does not overwrite when the object already exists (HEAD finds it)', async () => {
    const { files, seen } = store((req) => new Response(null, { status: req.method === 'HEAD' ? 200 : 500 }));
    expect(
      await files.put('invoices/2082-83/PI-2082-83-0001.pdf', new Uint8Array([1]), {
        contentType: 'application/pdf',
        noOverwrite: true,
      }),
    ).toBe(false);
    expect(seen.map((r) => r.method)).toEqual(['HEAD']);
  });

  it('sends If-None-Match and treats 412 as "already exists"', async () => {
    const { files, seen } = store((req) => new Response(null, { status: req.method === 'HEAD' ? 404 : 412 }));
    expect(await files.put('k', new Uint8Array([1]), { contentType: 'application/pdf', noOverwrite: true })).toBe(false);
    expect(seen[1]?.headers.get('if-none-match')).toBe('*');
  });

  it('returns the body, type and size on GET and null on 404', async () => {
    const { files } = store((req) =>
      req.url.endsWith('/missing')
        ? new Response('<Error/>', { status: 404 })
        : new Response('%PDF-1.7', { headers: { 'content-type': 'application/pdf', 'content-length': '8' } }),
    );
    expect(await files.get('missing')).toBeNull();
    const file = await files.get('found');
    expect(file?.contentType).toBe('application/pdf');
    expect(file?.size).toBe(8);
    expect(await new Response(file?.body).text()).toBe('%PDF-1.7');
  });

  it('deletes, and ignores objects that are already gone', async () => {
    const { files, seen } = store(() => new Response(null, { status: 204 }));
    await files.delete('k');
    expect(seen[0]?.method).toBe('DELETE');
  });

  it('throws a readable error on other failures', async () => {
    const { files } = store(() => new Response('<Code>AccessDenied</Code>', { status: 403 }));
    await expect(files.put('k', new Uint8Array([1]), { contentType: 'text/plain' })).rejects.toThrow(/403.*AccessDenied/);
  });
});
