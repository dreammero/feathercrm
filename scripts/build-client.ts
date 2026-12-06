// Copies vendored browser assets (Pico, htmx, the Epilogue UI font) into public/vendor and bundles src/client/{app,pdf,landing-head}.ts into public/.
import { copyFileSync, mkdirSync } from 'node:fs';
import { build } from 'esbuild';

const root = new URL('..', import.meta.url).pathname;
const vendor = `${root}public/vendor/`;
mkdirSync(vendor, { recursive: true });
for (const [from, to] of [
  ['node_modules/@picocss/pico/css/pico.min.css', 'pico.min.css'],
  ['node_modules/htmx.org/dist/htmx.min.js', 'htmx.min.js'],
  ['node_modules/@fontsource-variable/epilogue/files/epilogue-latin-wght-normal.woff2', 'epilogue.woff2'],
  ['node_modules/@fontsource-variable/epilogue/files/epilogue-latin-ext-wght-normal.woff2', 'epilogue-ext.woff2'],
]) {
  copyFileSync(`${root}${from}`, `${vendor}${to}`);
}
await build({
  entryPoints: {
    app: `${root}src/client/app.ts`,
    pdf: `${root}src/client/pdf.ts`,
    'landing-head': `${root}src/client/landing-head.ts`,
  },
  outdir: `${root}public`,
  bundle: true,
  minify: true,
  format: 'iife',
  target: 'es2022',
  logLevel: 'warning',
});
console.log('public/vendor and client bundles ready');
