// Copies vendored browser assets (Pico, htmx, the Epilogue UI font) into public/vendor, bundles
// src/client/{app,pdf,landing-head}.ts into public/, and src/styles/{app,landing}.css (with their
// @imports, the shared tokens first) into public/app.css and public/landing.css.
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
await build({
  entryPoints: { app: `${root}src/styles/app.css`, landing: `${root}src/styles/landing.css` },
  outdir: `${root}public`,
  bundle: true,
  minify: true,
  // Fonts and images are served from the site root; the bundle keeps those URLs as they are.
  external: ['/vendor/*', '/images/*', '/assets/*'],
  target: ['chrome123', 'safari17.5', 'firefox120'],
  logLevel: 'warning',
});
console.log('public/vendor, client bundles and stylesheets ready');
