// Form parsing with per-field error messages. Values are kept as submitted so the form can be re-rendered.

export type FormValues = Record<string, string>;
export type FieldErrors = Record<string, string>;

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const PAN = /^\d{9}$/;

/** Fields whose value differs, as { field: [before, after] } for the audit log. */
export function changedFields(before: FormValues, after: FormValues): Record<string, [string, string]> {
  const changes: Record<string, [string, string]> = {};
  for (const [k, v] of Object.entries(after)) if ((before[k] ?? '') !== v) changes[k] = [before[k] ?? '', v];
  return changes;
}

export function formValues(body: Record<string, unknown>): FormValues {
  const out: FormValues = {};
  for (const [k, v] of Object.entries(body)) if (typeof v === 'string') out[k] = v.trim();
  return out;
}

export class FormReader {
  readonly errors: FieldErrors = {};
  constructor(readonly values: FormValues) {}

  get ok(): boolean {
    return Object.keys(this.errors).length === 0;
  }

  private fail(name: string, message: string) {
    this.errors[name] ??= message;
  }

  text(name: string, label: string, opts: { max?: number } = {}): string {
    const v = this.values[name] ?? '';
    if (!v) this.fail(name, `${label} is required.`);
    if (v.length > (opts.max ?? 200)) this.fail(name, `${label} must be at most ${opts.max ?? 200} characters.`);
    return v;
  }

  optional(name: string, label: string, opts: { max?: number } = {}): string | null {
    const v = this.values[name] ?? '';
    if (v.length > (opts.max ?? 200)) this.fail(name, `${label} must be at most ${opts.max ?? 200} characters.`);
    return v || null;
  }

  email(name: string, label: string, opts: { required?: boolean } = {}): string | null {
    const v = (this.values[name] ?? '').toLowerCase();
    if (!v) {
      if (opts.required) this.fail(name, `${label} is required.`);
      return null;
    }
    if (!EMAIL.test(v) || v.length > 200) this.fail(name, `${label}: enter a valid email address.`);
    return v;
  }

  /** A list of addresses separated by commas, semicolons or new lines: lower-cased, duplicates removed, at most `max`. */
  emails(name: string, label: string, opts: { required?: boolean; max?: number } = {}): string[] {
    const list = [
      ...new Set(
        (this.values[name] ?? '')
          .split(/[,;\n]/)
          .map((a) => a.trim().toLowerCase())
          .filter(Boolean),
      ),
    ];
    const bad = list.find((a) => !EMAIL.test(a) || a.length > 200);
    if (!list.length && opts.required) this.fail(name, `${label} is required.`);
    else if (bad) this.fail(name, `${label}: "${bad}" is not a valid email address.`);
    else if (list.length > (opts.max ?? 10)) this.fail(name, `${label}: at most ${opts.max ?? 10} addresses.`);
    return list;
  }

  /** Nepali PAN/VAT number: optional, 9 digits. */
  pan(name: string, label: string): string | null {
    const v = (this.values[name] ?? '').replace(/\s+/g, '');
    if (v && !PAN.test(v)) this.fail(name, `${label} must be 9 digits.`);
    return v || null;
  }

  int(name: string, label: string, opts: { min: number; max: number; required?: boolean }): number | null {
    const v = this.values[name] ?? '';
    if (!v) {
      if (opts.required) this.fail(name, `${label} is required.`);
      return null;
    }
    const n = Number(v);
    if (!/^-?\d+$/.test(v) || n < opts.min || n > opts.max)
      this.fail(name, `${label} must be a whole number between ${opts.min} and ${opts.max}.`);
    return n;
  }

  /** Percentage with up to 2 decimals → basis points (13 → 1300). */
  percentBps(name: string, label: string): number {
    const v = this.values[name] ?? '';
    const n = Number(v);
    if (!/^\d+(\.\d{1,2})?$/.test(v) || n < 0 || n > 100) {
      this.fail(name, `${label} must be between 0 and 100 (up to 2 decimals).`);
      return 0;
    }
    return Math.round(n * 100);
  }

  pattern(name: string, label: string, test: RegExp | ((v: string) => boolean), message: string): string {
    const v = this.values[name] ?? '';
    const ok = typeof test === 'function' ? test(v) : test.test(v);
    if (!ok) this.fail(name, `${label}: ${message}`);
    return v;
  }

  /** Optional calendar date in ISO form (YYYY-MM-DD, as sent by <input type="date">). */
  date(name: string, label: string): string | null {
    const v = this.values[name] ?? '';
    if (!v) return null;
    const d = new Date(`${v}T00:00:00Z`);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(v) || Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== v)
      this.fail(name, `${label}: enter a valid date.`);
    return v;
  }

  oneOf<T extends string>(name: string, label: string, options: readonly T[]): T {
    const v = this.values[name] ?? '';
    const found = options.find((o) => o === v);
    if (!found) this.fail(name, `${label}: choose one of the options.`);
    return found ?? options[0] ?? (v as T);
  }

  check(name: string, error: string | null) {
    if (error) this.fail(name, error);
  }

  bool(name: string): boolean {
    return (this.values[name] ?? '') !== '';
  }
}
