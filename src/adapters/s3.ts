// S3-compatible object storage (self-hosted Garage in production, also works with AWS S3, B2, SeaweedFS…).
// Path-style URLs; payloads are sent unsigned (TLS protects integrity) so large uploads cost no CPU for hashing.
import { AwsClient } from 'aws4fetch';
import type { FileStore } from '../ports/index.ts';

export interface S3Options {
  endpoint: string;
  bucket: string;
  region: string;
  accessKeyId: string;
  secretAccessKey: string;
  fetcher?: typeof fetch;
}

const encodeKey = (key: string) => key.split('/').map(encodeURIComponent).join('/');

export function s3FileStore(o: S3Options): FileStore {
  const client = new AwsClient({
    accessKeyId: o.accessKeyId,
    secretAccessKey: o.secretAccessKey,
    service: 's3',
    region: o.region,
  });
  const base = `${o.endpoint.replace(/\/+$/, '')}/${o.bucket}/`;
  const doFetch = o.fetcher ?? fetch;

  async function call(method: string, key: string, init: RequestInit = {}): Promise<Response> {
    const headers = new Headers(init.headers);
    headers.set('x-amz-content-sha256', 'UNSIGNED-PAYLOAD');
    const signed = await client.sign(base + encodeKey(key), { ...init, method, headers });
    return doFetch(signed);
  }

  async function failure(res: Response, what: string): Promise<Error> {
    const detail = (await res.text().catch(() => '')).slice(0, 300);
    return new Error(`Object storage ${what} failed: ${res.status} ${detail}`);
  }

  return {
    async put(key, body, { contentType, noOverwrite, length }) {
      if (noOverwrite) {
        const head = await call('HEAD', key);
        if (head.ok) return false;
        if (head.status !== 404) throw await failure(head, `HEAD ${key}`);
      }
      const headers: Record<string, string> = { 'content-type': contentType };
      if (noOverwrite) headers['if-none-match'] = '*';
      if (length !== undefined) headers['content-length'] = String(length);
      const res = await call('PUT', key, { body, headers });
      if (res.status === 412) return false;
      if (!res.ok) throw await failure(res, `PUT ${key}`);
      return true;
    },
    async get(key) {
      const res = await call('GET', key);
      if (res.status === 404) return null;
      if (!res.ok || !res.body) throw await failure(res, `GET ${key}`);
      return {
        body: res.body,
        contentType: res.headers.get('content-type') ?? 'application/octet-stream',
        size: Number(res.headers.get('content-length') ?? 0),
      };
    },
    async delete(key) {
      const res = await call('DELETE', key);
      if (!res.ok && res.status !== 404) throw await failure(res, `DELETE ${key}`);
    },
  };
}
