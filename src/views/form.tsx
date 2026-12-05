import type { FieldErrors, FormValues } from '../domain/validate.ts';

export interface FormState {
  values: FormValues;
  errors: FieldErrors;
}

interface FieldProps {
  form: FormState;
  name: string;
  label: string;
  type?: 'text' | 'email' | 'url' | 'number' | 'date' | 'color';
  hint?: string;
  required?: boolean;
  step?: string;
}

function describedBy(form: FormState, name: string, hint?: string) {
  if (form.errors[name]) return `${name}-error`;
  return hint ? `${name}-hint` : undefined;
}

function Help(props: { form: FormState; name: string; hint?: string }) {
  const error = props.form.errors[props.name];
  if (error)
    return (
      <small id={`${props.name}-error`} class="field-error">
        {error}
      </small>
    );
  return props.hint ? <small id={`${props.name}-hint`}>{props.hint}</small> : null;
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
