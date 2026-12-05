// Spike (a): measure CPU time of renderProforma in V8 (same engine as Workers).
// Usage: node src/bench.ts            -> runs every config, each in a fresh process
//        node src/bench.ts <config>   -> runs one config (used internally)
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { renderProforma, hotelNiwas, type RenderOptions } from './render.ts';

const here = new URL('..', import.meta.url).pathname;
const read = (p: string) => new Uint8Array(readFileSync(here + p));

const configs: Record<string, () => RenderOptions> = {
  'standard-nologo': () => ({ fontMode: 'standard' }),
  'standard-jpg': () => ({ fontMode: 'standard', logo: { bytes: read('assets/logo.jpg'), kind: 'jpg' } }),
  'standard-png': () => ({ fontMode: 'standard', logo: { bytes: read('assets/logo.png'), kind: 'png' } }),
  'embedded-jpg': () => ({ fontMode: 'embedded', fonts: fonts(), logo: { bytes: read('assets/logo.jpg'), kind: 'jpg' } }),
  'embedded-png': () => ({ fontMode: 'embedded', fonts: fonts(), logo: { bytes: read('assets/logo.png'), kind: 'png' } }),
};

function fonts() {
  return {
    regular: read('assets/fonts/arimo-400-normal.ttf'),
    bold: read('assets/fonts/arimo-700-normal.ttf'),
    italic: read('assets/fonts/arimo-400-italic.ttf'),
    boldItalic: read('assets/fonts/arimo-700-italic.ttf'),
  };
}

const cpuMs = (start: NodeJS.CpuUsage) => {
  const d = process.cpuUsage(start);
  return (d.user + d.system) / 1000;
};

async function runOne(name: string) {
  const opts = { ...configs[name](), fixedDate: new Date('2025-10-14T00:00:00Z') };
  let t = process.cpuUsage();
  const first = await renderProforma(hotelNiwas, opts);
  const cold = cpuMs(t);
  const warm: number[] = [];
  for (let i = 0; i < 30; i++) {
    t = process.cpuUsage();
    await renderProforma(hotelNiwas, opts);
    warm.push(cpuMs(t));
  }
  warm.sort((a, b) => a - b);
  mkdirSync(here + 'out', { recursive: true });
  writeFileSync(`${here}out/${name}.pdf`, first);
  console.log(
    JSON.stringify({ name, coldMs: +cold.toFixed(1), warmMedianMs: +warm[15].toFixed(1), warmP90Ms: +warm[27].toFixed(1), bytes: first.length }),
  );
}

const arg = process.argv[2];
if (arg) await runOne(arg);
else for (const name of Object.keys(configs)) process.stdout.write(execFileSync(process.execPath, [new URL(import.meta.url).pathname, name]));
