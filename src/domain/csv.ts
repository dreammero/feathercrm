// CSV for export and import (RFC 4180). Output opens cleanly in Excel and LibreOffice: a UTF-8 byte-order
// mark, CRLF line ends, and text that a spreadsheet would run as a formula prefixed with an apostrophe.

export type CsvValue = string | number | null | undefined;

/** Text starting with one of these runs as a formula in a spreadsheet (CSV injection). */
const FORMULA_START = /^[=+\-@\t\r]/;
const NEEDS_QUOTES = /[",\r\n]/;

function cell(value: CsvValue): string {
  if (value === null || value === undefined) return '';
  if (typeof value === 'number') return String(value);
  const text = FORMULA_START.test(value) ? `'${value}` : value;
  return NEEDS_QUOTES.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
}

export function toCsv(header: readonly string[], rows: readonly (readonly CsvValue[])[]): string {
  const lines = [header, ...rows].map((r) => r.map(cell).join(','));
  return `\uFEFF${lines.join('\r\n')}\r\n`;
}

/** Splits CSV text into records of fields. A header line with semicolons and no commas switches the delimiter. */
export function parseCsv(input: string): string[][] {
  const text = input.startsWith('\uFEFF') ? input.slice(1) : input;
  const firstLine = text.slice(0, text.search(/\r?\n|$/));
  const delimiter = firstLine.includes(';') && !firstLine.includes(',') ? ';' : ',';
  const records: string[][] = [];
  let record: string[] = [];
  let field = '';
  let quoted = false;
  const endRecord = () => {
    record.push(field);
    records.push(record);
    record = [];
    field = '';
  };
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quoted) {
      if (ch !== '"') field += ch;
      else if (text[i + 1] === '"') {
        field += '"';
        i++;
      } else quoted = false;
    } else if (ch === '"') quoted = true;
    else if (ch === delimiter) {
      record.push(field);
      field = '';
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && text[i + 1] === '\n') i++;
      endRecord();
    } else field += ch;
  }
  if (field || record.length) endRecord();
  return records;
}

/** Undoes the formula guard of toCsv, so an exported file imports unchanged. */
const unguard = (v: string) => (v.startsWith("'") && FORMULA_START.test(v.slice(1)) ? v.slice(1) : v);

export interface CsvRecord {
  /** Row number as a spreadsheet shows it: the header is row 1. */
  row: number;
  values: Record<string, string>;
}

/** Records keyed by their lower-cased, trimmed header, cells trimmed; rows with only empty cells are left out. */
export function csvRecords(input: string): { header: string[]; records: CsvRecord[] } {
  const [head = [], ...rows] = parseCsv(input);
  const header = head.map((h) => h.trim().toLowerCase());
  const records: CsvRecord[] = [];
  rows.forEach((fields, i) => {
    if (fields.every((f) => !f.trim())) return;
    const values: Record<string, string> = {};
    header.forEach((h, col) => {
      if (h) values[h] = unguard(fields[col] ?? '').trim();
    });
    records.push({ row: i + 2, values });
  });
  return { header, records };
}
