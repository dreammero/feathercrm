// List pages: a card with a toolbar (search, filters, columns, export, import), the table, and a footer with
// the row count and pages. The server renders every row; src/client/table.ts adds search, sorting, column
// choice, selection, pages and "export what is shown". Without JavaScript the table simply shows all rows.
import type { Child } from 'hono/jsx';
import { Icon } from './icons.tsx';

export interface Column {
  label: string;
  /** Right-aligned figures. */
  num?: boolean;
  /** How the column sorts; cells may carry data-value (an ISO date or a number) to sort by. Off when false. */
  sort?: 'text' | 'num' | 'date' | false;
  /** The Columns menu can hide it (default true). */
  optional?: boolean;
  /** Left out of the CSV export (actions). */
  noExport?: boolean;
  /** Shown as an empty header with this name for screen readers. */
  hiddenLabel?: boolean;
}

interface DataTableProps {
  /** Key for the remembered column choice and page size. */
  id: string;
  /** Plural noun for counts and the export file: "clients". */
  noun: string;
  columns: Column[];
  /** The <tbody> (rows are swapped by the filters, so it carries its own id). */
  body: Child;
  foot?: Child;
  select?: boolean;
  search?: { placeholder: string; action?: string; value?: string };
  filters?: Child;
  exportAll?: string;
  importHref?: string;
  /** No toolbar: a titled card (the dashboard). */
  title?: Child;
}

export function DataTable(p: DataTableProps) {
  const select = p.select ?? false;
  const optional = p.columns.map((c, i) => ({ c, i })).filter(({ c }) => c.optional !== false && !c.hiddenLabel);
  const offset = select ? 1 : 0;
  return (
    <div class="table-card" data-table={p.id} data-noun={p.noun}>
      {p.title ? (
        <div class="table-title">{p.title}</div>
      ) : (
        <div class="table-toolbar">
          {p.search && (
            <form class="table-search" role="search" method="get" action={p.search.action ?? ''}>
              <Icon name="search" />
              <input
                type="search"
                name="q"
                value={p.search.value ?? ''}
                placeholder={p.search.placeholder}
                aria-label={p.search.placeholder}
                data-table-search
              />
            </form>
          )}
          {p.filters}
          <div class="table-tools">
            {optional.length > 1 && (
              <details class="menu" data-columns-menu hidden>
                <summary class="tool-button">
                  <Icon name="columns" />
                  <span>Columns</span>
                </summary>
                <div class="menu-panel">
                  <p class="menu-label">Show columns</p>
                  {optional.map(({ c, i }) => (
                    <label class="menu-check">
                      <input type="checkbox" data-column={String(i + offset)} checked />
                      {c.label}
                    </label>
                  ))}
                </div>
              </details>
            )}
            {(p.exportAll || select) && (
              <details class="menu">
                <summary class="tool-button">
                  <Icon name="download" />
                  <span>Export</span>
                </summary>
                <div class="menu-panel menu-end">
                  <p class="menu-label">CSV file</p>
                  {select && (
                    <button type="button" class="menu-item" data-export="selected" disabled hidden>
                      Selected rows <span class="menu-count" data-selected-count></span>
                    </button>
                  )}
                  <button type="button" class="menu-item" data-export="view" hidden>
                    Rows shown <span class="menu-count" data-shown-count></span>
                  </button>
                  {p.exportAll && (
                    <a class="menu-item" href={p.exportAll} download>
                      All {p.noun}
                    </a>
                  )}
                </div>
              </details>
            )}
            {p.importHref && (
              <a class="tool-button" href={p.importHref}>
                <Icon name="upload" />
                <span>Import</span>
              </a>
            )}
          </div>
        </div>
      )}
      <div class="table-scroll">
        <table>
          <thead>
            <tr>
              {select && (
                <th class="select" scope="col">
                  <input type="checkbox" data-select-all aria-label={`Select all shown ${p.noun}`} />
                </th>
              )}
              {p.columns.map((c) => (
                <th
                  scope="col"
                  class={c.num ? 'num' : undefined}
                  data-sort={c.sort === false || c.hiddenLabel ? undefined : (c.sort ?? 'text')}
                  data-no-export={c.noExport ? '' : undefined}
                >
                  {c.hiddenLabel ? <span class="visually-hidden">{c.label}</span> : c.label}
                </th>
              ))}
            </tr>
          </thead>
          {p.body}
          {p.foot}
        </table>
      </div>
      <div class="table-foot" data-table-foot hidden>
        <p class="table-status" data-table-status aria-live="polite"></p>
        <div class="table-pages">
          <label class="page-size">
            <span>Rows</span>
            <select data-page-size aria-label="Rows per page">
              <option>10</option>
              <option selected>25</option>
              <option>50</option>
              <option>100</option>
            </select>
          </label>
          <nav class="pager" aria-label={`Pages of ${p.noun}`} data-pager></nav>
        </div>
      </div>
    </div>
  );
}

/** The first cell of a selectable row. */
export function SelectCell(p: { label: string }) {
  return (
    <td class="select">
      <input type="checkbox" data-select aria-label={p.label} />
    </td>
  );
}

/** The single row of an empty table. */
export function EmptyRow(p: { colspan: number; children: Child }) {
  return (
    <tr class="empty-row">
      <td colspan={p.colspan}>{p.children}</td>
    </tr>
  );
}

/** A compact filter select for the toolbar, its label read by screen readers. */
export function ToolbarSelect(p: {
  name: string;
  label: string;
  value: string;
  placeholder: string;
  options: readonly (readonly [value: string, label: string])[];
}) {
  return (
    <label class="toolbar-select">
      <span class="visually-hidden">{p.label}</span>
      <select name={p.name}>
        <option value="">{p.placeholder}</option>
        {p.options.map(([value, label]) => (
          <option value={value} selected={value === p.value}>
            {label}
          </option>
        ))}
      </select>
    </label>
  );
}

/** Page title with a short line under it and the page's main actions on the right. */
export function PageHead(p: { title: Child; sub?: Child; children?: Child }) {
  return (
    <div class="page-head">
      <div class="page-title">
        <h1>{p.title}</h1>
        {p.sub && <p class="page-sub">{p.sub}</p>}
      </div>
      {p.children && <div class="actions">{p.children}</div>}
    </div>
  );
}
