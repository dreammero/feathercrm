import { describe, expect, it } from 'vitest';
import { formatNumber, parseNumberFormat } from '../src/domain/numbering.ts';

describe('invoice number format', () => {
  it('parses the default format', () => {
    expect(parseNumberFormat('PI-{FY}-{SEQ:4}')).toEqual({ ok: true, value: { before: 'PI-', between: '-', after: '', pad: 4 } });
  });

  it('formats PI-2082-83-0001', () => {
    const f = parseNumberFormat('PI-{FY}-{SEQ:4}');
    if (!f.ok) throw new Error(f.error);
    expect(formatNumber(f.value, '2082-83', 1)).toBe('PI-2082-83-0001');
    expect(formatNumber(f.value, '2082-83', 12345)).toBe('PI-2082-83-12345');
  });

  it('accepts {SEQ} without padding and text after the sequence', () => {
    const f = parseNumberFormat('DM/{FY}/{SEQ}/P');
    expect(f).toEqual({ ok: true, value: { before: 'DM/', between: '/', after: '/P', pad: 1 } });
  });

  it.each([
    ['PI-{SEQ:4}', /\{FY\}/],
    ['PI-{FY}', /\{SEQ/],
    ['{SEQ:4}-{FY}', /before/],
    ['PI {FY}-{SEQ:4}', /letters/],
    ['PI-{FY}-{SEQ:9}', /1 and 8/],
    ['PI-{FY}-{FY}-{SEQ:4}', /once/],
  ])('rejects %s', (format, message) => {
    const f = parseNumberFormat(format);
    expect(f.ok).toBe(false);
    if (!f.ok) expect(f.error).toMatch(message);
  });
});
