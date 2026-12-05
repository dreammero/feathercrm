// In-memory FileStore for tests (and as a reference implementation of the port).
import type { FileStore } from '../ports/index.ts';

export function memoryFileStore(): FileStore & { keys(): string[] } {
  const objects = new Map<string, { bytes: Uint8Array; contentType: string }>();
  return {
    keys: () => [...objects.keys()],
    async put(key, body, { contentType, noOverwrite }) {
      if (noOverwrite && objects.has(key)) return false;
      const bytes =
        body instanceof ReadableStream ? new Uint8Array(await new Response(body).arrayBuffer()) : new Uint8Array(body);
      objects.set(key, { bytes, contentType });
      return true;
    },
    async get(key) {
      const obj = objects.get(key);
      if (!obj) return null;
      return { body: new Blob([obj.bytes]).stream(), contentType: obj.contentType, size: obj.bytes.length };
    },
    async delete(key) {
      objects.delete(key);
    },
  };
}
