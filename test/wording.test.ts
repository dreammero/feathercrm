// Every document is a PROFORMA INVOICE. "Tax invoice" may appear only in the proforma note and in the
// reconciliation fields ("Tax invoice no.", "Tax invoice date"); see CLAUDE.md.
import { describe, expect, it } from 'vitest';

const sources = import.meta.glob(['../src/**/*.{ts,tsx}', '../public/*.{css,html}'], {
  query: '?raw',
  import: 'default',
  eager: true,
});

const ALLOWED = [/Tax invoice will be provided later/, /Tax invoice no\./, /Tax invoice date/];

function withoutComments(code: string): string {
  return code.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:'"`])\/\/.*$/gm, '$1');
}

describe('proforma wording', () => {
  it('scans the application sources', () => {
    expect(Object.keys(sources).length).toBeGreaterThan(20);
  });

  it('never calls a document a tax invoice', () => {
    const offending: string[] = [];
    for (const [file, raw] of Object.entries(sources)) {
      withoutComments(String(raw))
        .split('\n')
        .forEach((line, i) => {
          if (/tax\s+invoice/i.test(line) && !ALLOWED.some((a) => a.test(line)))
            offending.push(`${file}:${i + 1}: ${line.trim()}`);
        });
    }
    expect(offending).toEqual([]);
  });
});
