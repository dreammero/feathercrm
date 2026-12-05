// Copies vendored browser assets into public/vendor and bundles src/client/*.ts into public/ (M4 adds pdf.js).
import { copyFileSync, mkdirSync } from 'node:fs';
import { build } from 'esbuild';

const root = new URL('..', import.meta.url).pathname;
const vendor = `${root}public/vendor/`;
mkdirSync(vendor, { recursive: true });
for (const [from, to] of [
  ['node_modules/@picocss/pico/css/pico.min.css', 'pico.min.css'],
  ['node_modules/htmx.org/dist/htmx.min.js', 'htmx.min.js'],
]) {
  copyFileSync(`${root}${from}`, `${vendor}${to}`);
}
await build({
  entryPoints: { upload: `${root}src/client/upload.ts` },
  outdir: `${root}public`,
  bundle: true,
  minify: true,
  format: 'iife',
  target: 'es2022',
  logLevel: 'warning',
});
console.log('public/vendor and client bundles ready');
