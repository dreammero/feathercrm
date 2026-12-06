// CSV for export and import: spreadsheet-safe output, and a parser that reads it back.
import { describe, expect, it } from 'vitest';
import { csvRecords, parseCsv, toCsv } from '../src/domain/csv.ts';

describe('CSV output', () => {
  it('starts with a byte-order mark and ends lines with CRLF, so Excel reads UTF-8', () => {
    const csv = toCsv(['name', 'total'], [['Hotel Niwas', 17000]]);
    expect(csv.startsWith('\uFEFF')).toBe(true);
    expect(csv).toBe('\uFEFFname,total\r\nHotel Niwas,17000\r\n');
  });

  it('quotes commas, quotes and line breaks', () => {
    const csv = toCsv(['a', 'b', 'c'], [['Barahipath, Pokhara', 'the "best" hotel', 'line one\nline two']]);
    expect(csv.split('\r\n')[1]).toBe('"Barahipath, Pokhara","the ""best"" hotel","line one\nline two"');
  });

  it('writes null and undefined as empty cells', () => {
    expect(toCsv(['a', 'b'], [[null, undefined]]).split('\r\n')[1]).toBe(',');
  });

  it('defuses text that a spreadsheet would run as a formula', () => {
    const csv = toCsv(['v'], [['=HYPERLINK("http://evil")'], ['+977 61 000000'], ['-x'], ['@SUM(A1)'], ['\tx']]);
    expect(csv.split('\r\n').slice(1, 6)).toEqual([
      '"\'=HYPERLINK(""http://evil"")"',
      "'+977 61 000000",
      "'-x",
      "'@SUM(A1)",
      "'\tx",
    ]);
  });

  it('leaves numbers alone, negative ones included', () => {
    expect(toCsv(['v'], [[-12.5]]).split('\r\n')[1]).toBe('-12.5');
  });
});

describe('CSV input', () => {
  it('reads quoted fields, doubled quotes, line breaks inside quotes and CRLF', () => {
    expect(parseCsv('a,b\r\n"x, y","say ""hi"""\r\n"two\nlines",z\r\n')).toEqual([
      ['a', 'b'],
      ['x, y', 'say "hi"'],
      ['two\nlines', 'z'],
    ]);
  });

  it('ignores a byte-order mark and a missing final newline', () => {
    expect(parseCsv('\uFEFFname\nNiwas')).toEqual([['name'], ['Niwas']]);
  });

  it('reads semicolon-separated files when the header uses semicolons', () => {
    expect(parseCsv('name;phone\nNiwas;123\n')).toEqual([
      ['name', 'phone'],
      ['Niwas', '123'],
    ]);
  });

  it('reads back what toCsv wrote, formula guard included', () => {
    const rows = [['=1+1', '+977 61 000000', 'a, "b"', '-']];
    const csv = toCsv(['x', 'phone', 'text', 'dash'], rows);
    const { header, records } = csvRecords(csv);
    expect(header).toEqual(['x', 'phone', 'text', 'dash']);
    expect(records).toEqual([{ row: 2, values: { x: '=1+1', phone: '+977 61 000000', text: 'a, "b"', dash: '-' } }]);
  });

  it('maps rows by lower-cased header, trims cells, skips blank rows and numbers rows as a spreadsheet does', () => {
    const { header, records } = csvRecords(' Name ,Billing_Email\n Niwas , A@B.COM \n,\n\nTreks,\n');
    expect(header).toEqual(['name', 'billing_email']);
    expect(records).toEqual([
      { row: 2, values: { name: 'Niwas', billing_email: 'A@B.COM' } },
      { row: 5, values: { name: 'Treks', billing_email: '' } },
    ]);
  });
});
