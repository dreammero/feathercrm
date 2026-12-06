// List tables (src/views/table.tsx): search, sort, choose columns, select rows, pages, and CSV of what is shown.
// The server renders every row; this works on those rows. The filters swap <tbody> through HTMX, which re-applies it all.
import { toCsv } from '../domain/csv.ts';

type SortKind = 'text' | 'num' | 'date';

interface State {
  query: string;
  sortCol: number | null;
  sortDir: 1 | -1;
  page: number;
  pageSize: number;
  hidden: Set<number>;
}

const views = new WeakMap<HTMLElement, TableView>();
const stored = (key: string) => {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
};
const store = (key: string, value: string) => {
  try {
    localStorage.setItem(key, value);
  } catch {
    /* private mode: the choice lasts for this page only */
  }
};

/** The words a reader hears: decorations marked aria-hidden (a client's avatar initials) are left out. */
function spokenText(el: Node | undefined): string {
  if (!el) return '';
  if (el instanceof Element && el.getAttribute('aria-hidden') === 'true') return '';
  if (el.nodeType === Node.TEXT_NODE) return el.textContent ?? '';
  let text = '';
  el.childNodes.forEach((child) => (text += spokenText(child)));
  return text;
}
const cellText = (cell: Element | undefined) => spokenText(cell).replace(/\s+/g, ' ').trim();

class TableView {
  private readonly table: HTMLTableElement;
  private readonly id: string;
  private readonly noun: string;
  private readonly state: State;
  private matches: HTMLTableRowElement[] = [];

  constructor(private readonly root: HTMLElement) {
    this.table = root.querySelector('table') as HTMLTableElement;
    this.id = root.dataset.table ?? 'table';
    this.noun = root.dataset.noun ?? 'rows';
    const hidden = (stored(`feather:${this.id}:hidden`) ?? '').split(',').filter(Boolean).map(Number);
    this.state = {
      query: '',
      sortCol: null,
      sortDir: 1,
      page: 1,
      pageSize: Number(stored(`feather:${this.id}:pageSize`)) || 25,
      hidden: new Set(hidden),
    };
    this.wire();
    this.refresh();
  }

  private get body() {
    return this.table.tBodies[0];
  }

  private dataRows(): HTMLTableRowElement[] {
    return [...(this.body?.rows ?? [])].filter((r) => !r.classList.contains('empty-row') && !r.classList.contains('no-match'));
  }

  private headers(): HTMLTableCellElement[] {
    return [...(this.table.tHead?.rows[0]?.cells ?? [])];
  }

  private wire() {
    const root = this.root;
    root.querySelector<HTMLElement>('[data-table-foot]')?.removeAttribute('hidden');
    root.querySelector<HTMLElement>('[data-columns-menu]')?.removeAttribute('hidden');
    root.querySelectorAll<HTMLElement>('[data-export]').forEach((b) => b.removeAttribute('hidden'));

    const search = root.querySelector<HTMLInputElement>('[data-table-search]');
    if (search) {
      this.state.query = search.value.trim().toLowerCase();
      let timer = 0;
      search.addEventListener('input', () => {
        clearTimeout(timer);
        timer = window.setTimeout(() => {
          this.state.query = search.value.trim().toLowerCase();
          this.state.page = 1;
          this.apply();
        }, 120);
      });
      search.form?.addEventListener('submit', (e) => e.preventDefault());
    }

    this.headers().forEach((th, col) => {
      const kind = th.dataset.sort as SortKind | undefined;
      if (!kind) return;
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'sort';
      button.append(...th.childNodes);
      button.insertAdjacentHTML(
        'beforeend',
        '<svg class="icon" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M7 15l5 5 5-5"/><path d="M7 9l5-5 5 5"/></svg>',
      );
      th.append(button);
      button.addEventListener('click', () => {
        if (this.state.sortCol === col) this.state.sortDir = this.state.sortDir === 1 ? -1 : 1;
        else {
          this.state.sortCol = col;
          this.state.sortDir = 1;
        }
        this.sort();
        this.apply();
      });
    });

    root.querySelectorAll<HTMLInputElement>('[data-column]').forEach((box) => {
      const col = Number(box.dataset.column);
      box.checked = !this.state.hidden.has(col);
      box.addEventListener('change', () => {
        if (box.checked) this.state.hidden.delete(col);
        else this.state.hidden.add(col);
        store(`feather:${this.id}:hidden`, [...this.state.hidden].join(','));
        this.columns();
      });
    });

    const size = root.querySelector<HTMLSelectElement>('[data-page-size]');
    if (size) {
      size.value = String(this.state.pageSize);
      size.addEventListener('change', () => {
        this.state.pageSize = Number(size.value) || 25;
        this.state.page = 1;
        store(`feather:${this.id}:pageSize`, size.value);
        this.apply();
      });
    }

    root.addEventListener('change', (e) => {
      const box = e.target instanceof HTMLInputElement ? e.target : null;
      if (box?.matches('[data-select-all]')) {
        this.pageRows().forEach((r) => this.check(r, box.checked));
        this.selection();
      } else if (box?.matches('[data-select]')) {
        this.check(box.closest('tr'), box.checked);
        this.selection();
      }
    });

    root.addEventListener('click', (e) => {
      const target = e.target instanceof Element ? e.target : null;
      const exportButton = target?.closest<HTMLButtonElement>('[data-export]');
      if (exportButton) {
        this.download(exportButton.dataset.export === 'selected' ? this.selectedRows() : this.matches);
        exportButton.closest('details')?.removeAttribute('open');
      }
      const page = target?.closest<HTMLButtonElement>('[data-page]');
      if (page && !page.disabled) {
        this.state.page = Number(page.dataset.page);
        this.apply();
        this.root.scrollIntoView({ block: 'nearest' });
      }
    });
  }

  /** After load and after HTMX swaps the rows. */
  refresh() {
    this.state.page = 1;
    this.dataRows().forEach((r, i) => (r.dataset.order ??= String(i)));
    this.sort();
    this.columns();
    this.apply();
  }

  private check(row: HTMLTableRowElement | null, on: boolean) {
    const box = row?.querySelector<HTMLInputElement>('[data-select]');
    if (!row || !box) return;
    box.checked = on;
    row.classList.toggle('is-selected', on);
  }

  private selectedRows() {
    return this.dataRows().filter((r) => r.querySelector<HTMLInputElement>('[data-select]')?.checked);
  }

  private pageRows() {
    const start = (this.state.page - 1) * this.state.pageSize;
    return this.matches.slice(start, start + this.state.pageSize);
  }

  private sort() {
    const body = this.body;
    if (!body) return;
    const { sortCol, sortDir } = this.state;
    const rows = this.dataRows();
    const kind = sortCol === null ? null : ((this.headers()[sortCol]?.dataset.sort as SortKind | undefined) ?? 'text');
    const key = (r: HTMLTableRowElement) => {
      const cell = sortCol === null ? undefined : r.cells[sortCol];
      return cell?.dataset.value ?? cellText(cell);
    };
    rows.sort((a, b) => {
      if (sortCol === null || !kind) return Number(a.dataset.order) - Number(b.dataset.order);
      const x = key(a);
      const y = key(b);
      if (!x && y) return 1; // empties last either way
      if (x && !y) return -1;
      const diff = kind === 'num' ? Number(x) - Number(y) : x.localeCompare(y, undefined, { numeric: true, sensitivity: 'base' });
      return diff * sortDir || Number(a.dataset.order) - Number(b.dataset.order);
    });
    body.append(...rows);
    this.headers().forEach((th, col) => {
      if (!th.dataset.sort) return;
      if (col === sortCol) th.setAttribute('aria-sort', sortDir === 1 ? 'ascending' : 'descending');
      else th.removeAttribute('aria-sort');
    });
  }

  private columns() {
    for (const row of this.table.rows) {
      if (row.cells.length === 1 && (row.cells[0]?.colSpan ?? 1) > 1) continue;
      [...row.cells].forEach((cell, col) => cell.classList.toggle('col-hidden', this.state.hidden.has(col)));
    }
  }

  private apply() {
    const terms = this.state.query.split(/\s+/).filter(Boolean);
    const rows = this.dataRows();
    this.matches = rows.filter((r) => {
      const text = spokenText(r).toLowerCase();
      return terms.every((t) => text.includes(t));
    });
    const pages = Math.max(1, Math.ceil(this.matches.length / this.state.pageSize));
    this.state.page = Math.min(this.state.page, pages);
    const shown = new Set(this.pageRows());
    rows.forEach((r) => (r.hidden = !shown.has(r)));

    this.body?.querySelector('.no-match')?.remove();
    if (rows.length && !this.matches.length && this.body) {
      const tr = this.body.insertRow();
      tr.className = 'no-match';
      const td = tr.insertCell();
      td.colSpan = this.headers().length;
      td.textContent = `No ${this.noun} match “${this.state.query}”.`;
    }
    this.footer(pages);
    this.selection();
  }

  private footer(pages: number) {
    const total = this.matches.length;
    const start = (this.state.page - 1) * this.state.pageSize;
    const status = this.root.querySelector('[data-table-status]');
    if (status)
      status.textContent = total
        ? `${start + 1}–${Math.min(start + this.state.pageSize, total)} of ${total} ${this.noun}`
        : `No ${this.noun}`;
    const shownCount = this.root.querySelector('[data-shown-count]');
    if (shownCount) shownCount.textContent = String(total);

    const pager = this.root.querySelector('[data-pager]');
    if (!pager) return;
    const page = this.state.page;
    const button = (label: string, target: number, opts: { current?: boolean; disabled?: boolean; aria?: string } = {}) =>
      `<button type="button" class="page${opts.current ? ' is-current' : ''}" data-page="${target}"${opts.disabled ? ' disabled' : ''}${opts.current ? ' aria-current="page"' : ''}${opts.aria ? ` aria-label="${opts.aria}"` : ''}>${label}</button>`;
    const numbers: (number | '…')[] = [];
    for (let n = 1; n <= pages; n++) {
      if (n === 1 || n === pages || Math.abs(n - page) <= 1) numbers.push(n);
      else if (numbers[numbers.length - 1] !== '…') numbers.push('…');
    }
    pager.innerHTML =
      button('<span aria-hidden="true">‹</span> Previous', page - 1, { disabled: page === 1, aria: 'Previous page' }) +
      numbers
        .map((n) =>
          n === '…'
            ? '<span class="page-gap" aria-hidden="true">…</span>'
            : button(String(n), n, { current: n === page, aria: `Page ${n}` }),
        )
        .join('') +
      button('Next <span aria-hidden="true">›</span>', page + 1, { disabled: page === pages, aria: 'Next page' });
    pager.toggleAttribute('hidden', pages === 1);
  }

  private selection() {
    const selected = this.selectedRows().length;
    const all = this.root.querySelector<HTMLInputElement>('[data-select-all]');
    const onPage = this.pageRows();
    if (all) {
      const checked = onPage.filter((r) => r.querySelector<HTMLInputElement>('[data-select]')?.checked).length;
      all.checked = onPage.length > 0 && checked === onPage.length;
      all.indeterminate = checked > 0 && checked < onPage.length;
    }
    const count = this.root.querySelector('[data-selected-count]');
    if (count) count.textContent = String(selected);
    const button = this.root.querySelector<HTMLButtonElement>('[data-export="selected"]');
    if (button) button.disabled = selected === 0;
  }

  private download(rows: HTMLTableRowElement[]) {
    const columns = this.headers()
      .map((th, col) => ({ th, col }))
      .filter(({ th, col }) => !th.classList.contains('select') && !this.state.hidden.has(col) && !('noExport' in th.dataset));
    const header = columns.map(({ th }) => cellText(th));
    const body = rows.map((r) =>
      columns.map(({ col }) => {
        const cell = r.cells[col];
        return cell?.dataset.export ?? cellText(cell);
      }),
    );
    const blob = new Blob([toCsv(header, body)], { type: 'text/csv;charset=utf-8' });
    const link = document.createElement('a');
    const today = new Date();
    const date = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`;
    link.href = URL.createObjectURL(blob);
    link.download = `${this.noun}-${date}.csv`;
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(link.href), 1000);
  }
}

function init(root: ParentNode = document) {
  root.querySelectorAll<HTMLElement>('[data-table]').forEach((el) => {
    if (!views.has(el) && el.querySelector('table')) views.set(el, new TableView(el));
  });
}

init();
// The filters replace <tbody>; the table keeps its search, sort, columns and page size.
document.body.addEventListener('htmx:afterSettle', (e) => {
  const target = e.target instanceof Element ? e.target : null;
  const root = target?.closest<HTMLElement>('[data-table]');
  if (root) views.get(root)?.refresh();
  else init();
});

// Menus (Columns, Export) close on a click elsewhere and on Escape.
document.addEventListener('click', (e) => {
  const target = e.target instanceof Element ? e.target : null;
  document.querySelectorAll<HTMLDetailsElement>('details.menu[open]').forEach((d) => {
    if (!target || !d.contains(target)) d.removeAttribute('open');
  });
});
document.addEventListener('keydown', (e) => {
  if (e.key !== 'Escape') return;
  document.querySelectorAll<HTMLDetailsElement>('details.menu[open]').forEach((d) => {
    d.removeAttribute('open');
    d.querySelector('summary')?.focus();
  });
});
