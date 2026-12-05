// Copies vendored browser assets into public/vendor. M4 adds the esbuild bundle of src/pdf/client.ts → public/pdf.js.
import { copyFileSync, mkdirSync } from 'node:fs';

const root = new URL('..', import.meta.url).pathname;
const vendor = `${root}public/vendor/`;
mkdirSync(vendor, { recursive: true });
for (const [from, to] of [
  ['node_modules/@picocss/pico/css/pico.min.css', 'pico.min.css'],
  ['node_modules/htmx.org/dist/htmx.min.js', 'htmx.min.js'],
]) {
  copyFileSync(`${root}${from}`, `${vendor}${to}`);
}
console.log('public/vendor ready');
