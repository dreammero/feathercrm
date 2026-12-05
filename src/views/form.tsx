import type { FieldErrors, FormValues } from '../domain/validate.ts';

export interface FormState {
  values: FormValues;
  errors: FieldErrors;
  /** Prefix for element ids when several forms share a page. */
  prefix?: string;
}

export const emptyForm = (values: FormValues = {}, prefix?: string): FormState => ({ values, errors: {}, prefix });

interface FieldProps {
  form: FormState;
  name: string;
  label: string;
  type?: 'text' | 'email' | 'url' | 'number' | 'date' | 'color' | 'tel';
  hint?: string;
  required?: boolean;
  step?: string;
  autofocus?: boolean;
}

const helpId = (form: FormState, name: string, kind: 'error' | 'hint') => `${form.prefix ?? ''}${name}-${kind}`;

function describedBy(form: FormState, name: string, hint?: string) {
  if (form.errors[name]) return helpId(form, name, 'error');
  return hint ? helpId(form, name, 'hint') : undefined;
}

function Help(props: { form: FormState; name: string; hint?: string }) {
  const error = props.form.errors[props.name];
  if (error)
    return (
      <small id={helpId(props.form, props.name, 'error')} class="field-error">
        {error}
      </small>
    );
  return props.hint ? <small id={helpId(props.form, props.name, 'hint')}>{props.hint}</small> : null;
}

export function Field(p: FieldProps) {
  return (
    <label>
      {p.label}
      {p.required ? ' *' : ''}
      <input
        name={p.name}
        type={p.type ?? 'text'}
        value={p.form.values[p.name] ?? ''}
        required={p.required}
        step={p.step}
        autofocus={p.autofocus}
        aria-invalid={p.form.errors[p.name] ? 'true' : undefined}
        aria-describedby={describedBy(p.form, p.name, p.hint)}
      />
      <Help form={p.form} name={p.name} hint={p.hint} />
    </label>
  );
}

export function TextArea(p: Omit<FieldProps, 'type' | 'step'> & { rows?: number }) {
  return (
    <label>
      {p.label}
      {p.required ? ' *' : ''}
      <textarea
        name={p.name}
        rows={p.rows ?? 3}
        required={p.required}
        aria-invalid={p.form.errors[p.name] ? 'true' : undefined}
        aria-describedby={describedBy(p.form, p.name, p.hint)}
      >
        {p.form.values[p.name] ?? ''}
      </textarea>
      <Help form={p.form} name={p.name} hint={p.hint} />
    </label>
  );
}

export function Select(p: {
  form: FormState;
  name: string;
  label: string;
  options: readonly (readonly [value: string, label: string])[];
  placeholder?: string;
  hint?: string;
  required?: boolean;
}) {
  const current = p.form.values[p.name] ?? '';
  return (
    <label>
      {p.label}
      {p.required ? ' *' : ''}
      <select
        name={p.name}
        required={p.required}
        aria-invalid={p.form.errors[p.name] ? 'true' : undefined}
        aria-describedby={describedBy(p.form, p.name, p.hint)}
      >
        {p.placeholder !== undefined && <option value="">{p.placeholder}</option>}
        {p.options.map(([value, label]) => (
          <option value={value} selected={value === current}>
            {label}
          </option>
        ))}
      </select>
      <Help form={p.form} name={p.name} hint={p.hint} />
    </label>
  );
}

export function Checkbox(p: { form: FormState; name: string; label: string; hint?: string }) {
  return (
    <label>
      <input
        type="checkbox"
        name={p.name}
        role="switch"
        checked={!!p.form.values[p.name]}
        aria-describedby={describedBy(p.form, p.name, p.hint)}
      />
      {p.label}
      <Help form={p.form} name={p.name} hint={p.hint} />
    </label>
  );
}

export function ErrorSummary(p: { form: FormState }) {
  const count = Object.keys(p.form.errors).length;
  if (!count) return null;
  return (
    <p class="notice error" role="alert">
      Please fix {count === 1 ? 'the highlighted field' : `the ${count} highlighted fields`} below.
    </p>
  );
}
