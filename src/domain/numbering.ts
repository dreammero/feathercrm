// Invoice number format, e.g. "PI-{FY}-{SEQ:4}" → PI-2082-83-0001. The parts are passed to the issue SQL (PLAN.md §9).

export interface NumberFormat {
  before: string;
  between: string;
  after: string;
  pad: number;
}

export type Result<T> = { ok: true; value: T } | { ok: false; error: string };

const LITERAL = /^[A-Za-z0-9/_-]*$/;
const SEQ = /\{SEQ(?::(\d+))?\}/g;

export function parseNumberFormat(format: string): Result<NumberFormat> {
  const fail = (error: string): Result<NumberFormat> => ({ ok: false, error });
  if ((format.match(/\{FY\}/g) ?? []).length !== 1) return fail('The format must contain {FY} exactly once.');
  const seqs = [...format.matchAll(SEQ)];
  const seq = seqs[0];
  if (seqs.length !== 1 || !seq) return fail('The format must contain {SEQ} or {SEQ:n} exactly once.');
  const fyAt = format.indexOf('{FY}');
  if (seq.index < fyAt) return fail('{FY} must come before {SEQ}.');
  const pad = seq[1] ? Number(seq[1]) : 1;
  if (pad < 1 || pad > 8) return fail('The padding in {SEQ:n} must be between 1 and 8.');
  const value = {
    before: format.slice(0, fyAt),
    between: format.slice(fyAt + '{FY}'.length, seq.index),
    after: format.slice(seq.index + seq[0].length),
    pad,
  };
  if (![value.before, value.between, value.after].every((s) => LITERAL.test(s)))
    return fail('Outside {FY} and {SEQ}, use only letters, digits, "-", "/" and "_".');
  return { ok: true, value };
}

export function formatNumber(f: NumberFormat, fy: string, seq: number): string {
  return `${f.before}${fy}${f.between}${String(seq).padStart(f.pad, '0')}${f.after}`;
}
