// Checks an S3 endpoint (Garage) with the app's own adapter: write, read, no-overwrite, streamed upload, delete.
// Usage: S3_ENDPOINT=… S3_BUCKET=… S3_REGION=… S3_ACCESS_KEY_ID=… S3_SECRET_ACCESS_KEY=… node scripts/s3-smoke.ts
// (`pnpm s3:smoke` reads them from .dev.vars.)
import { AwsClient } from 'aws4fetch';
import { s3FileStore } from '../src/adapters/s3.ts';

const env = (name: string, fallback?: string) => {
  const v = process.env[name] ?? fallback;
  if (!v) throw new Error(`Missing ${name}`);
  return v;
};
const opts = {
  endpoint: env('S3_ENDPOINT'),
  bucket: env('S3_BUCKET', 'feather-crm'),
  region: env('S3_REGION', 'garage'),
  accessKeyId: env('S3_ACCESS_KEY_ID'),
  secretAccessKey: env('S3_SECRET_ACCESS_KEY'),
};
const files = s3FileStore(opts);
const key = `smoke/${Date.now()}-a file.txt`;
let failed = false;
const check = (label: string, ok: boolean, detail = '') => {
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${label}${detail ? ` (${detail})` : ''}`);
  failed ||= !ok;
};

check('put', await files.put(key, new TextEncoder().encode('first'), { contentType: 'text/plain' }));
const got = await files.get(key);
check('get', (await new Response(got?.body).text()) === 'first', `${got?.contentType}, ${got?.size} bytes`);
check(
  'noOverwrite refuses existing key',
  !(await files.put(key, new TextEncoder().encode('second'), { contentType: 'text/plain', noOverwrite: true })),
);
check('content unchanged', (await new Response((await files.get(key))?.body).text()) === 'first');

// Garage's own conditional write, without the adapter's HEAD pre-check.
const client = new AwsClient({ ...opts, service: 's3' });
const url = `${opts.endpoint.replace(/\/+$/, '')}/${opts.bucket}/${key.split('/').map(encodeURIComponent).join('/')}`;
const raw = await client.fetch(url, {
  method: 'PUT',
  body: 'third',
  headers: { 'if-none-match': '*', 'x-amz-content-sha256': 'UNSIGNED-PAYLOAD' },
});
// Garage 2.6 ignores If-None-Match on PUT (returns 200 and overwrites). The app does not rely on it: see PLAN.md §9.
console.log(`info server-side If-None-Match: ${raw.status === 412 ? 'honoured' : `ignored (HTTP ${raw.status})`}`);

const streamKey = `${key}.stream`;
const bytes = new Uint8Array(3 * 1024 * 1024).map((_, i) => i % 251);
const stream = new Blob([bytes]).stream();
check(
  'streamed put with length',
  await files.put(streamKey, stream, { contentType: 'application/octet-stream', length: bytes.length }),
);
const back = new Uint8Array(await new Response((await files.get(streamKey))?.body).arrayBuffer());
check(
  'streamed content round-trips',
  back.length === bytes.length && back.every((b, i) => b === bytes[i]),
  `${back.length} bytes`,
);

await files.delete(key);
await files.delete(streamKey);
check('delete', (await files.get(key)) === null && (await files.get(streamKey)) === null);
check('get missing → null', (await files.get('smoke/does-not-exist')) === null);
process.exit(failed ? 1 : 0);
