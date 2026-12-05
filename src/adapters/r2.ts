import type { FileStore } from '../ports/index.ts';

export function r2FileStore(bucket: R2Bucket): FileStore {
  return {
    async put(key, body, { contentType, noOverwrite }) {
      const written = await bucket.put(key, body, {
        httpMetadata: { contentType },
        ...(noOverwrite ? { onlyIf: { etagDoesNotMatch: '*' } } : {}),
      });
      return written !== null;
    },
    async get(key) {
      const obj = await bucket.get(key);
      if (!obj) return null;
      return { body: obj.body, contentType: obj.httpMetadata?.contentType ?? 'application/octet-stream', size: obj.size };
    },
    async delete(key) {
      await bucket.delete(key);
    },
  };
}
