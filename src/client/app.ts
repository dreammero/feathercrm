// Small browser behaviours used across pages. Bundled to public/app.js and loaded by the layout.
import './chart.ts';
import './folders.ts';
import './table.ts';
import './ui.ts';
import './upload.ts';

// A form or submit button with data-confirm asks before submitting (inline handlers are blocked by the CSP).
document.addEventListener(
  'submit',
  (e) => {
    const form = e.target;
    if (!(form instanceof HTMLFormElement)) return;
    const submitter = e.submitter instanceof HTMLElement ? e.submitter : null;
    const message = submitter?.dataset.confirm ?? form.dataset.confirm;
    if (message && !window.confirm(message)) {
      e.preventDefault();
      e.stopImmediatePropagation();
    }
  },
  true,
);

// A form with data-submit-once disables its buttons once submitted (after any confirm), so a double click sends one email.
document.addEventListener('submit', (e) => {
  const form = e.target;
  if (!(form instanceof HTMLFormElement) || !('submitOnce' in form.dataset) || e.defaultPrevented) return;
  // Disabled after the submission data is collected, so the submitter's own value is still sent.
  setTimeout(() => form.querySelectorAll('button').forEach((b) => (b.disabled = true)));
});

// Proforma editor: add a line from the <template>, remove a line. Both refresh the live totals via a change event.
document.addEventListener('click', (e) => {
  const target = e.target instanceof Element ? e.target : null;
  const add = target?.closest('[data-add-line]');
  const remove = target?.closest('[data-remove-line]');
  const form = (add ?? remove)?.closest('form');
  if (!form) return;
  if (add) {
    const template = form.querySelector<HTMLTemplateElement>('template[data-line-template]');
    const lines = form.querySelector('[data-lines]');
    if (!template || !lines) return;
    lines.append(template.content.cloneNode(true));
    lines.lastElementChild?.querySelector('textarea')?.focus();
  } else remove?.closest('[data-line]')?.remove();
  form.dispatchEvent(new Event('change', { bubbles: true }));
});
