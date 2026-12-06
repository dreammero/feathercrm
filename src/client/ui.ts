// Page chrome: the theme toggle, the phone menu and the settings tabs.

// ---------- theme ----------
// The server renders data-theme from the feather_theme cookie; without one the page follows the system setting.

const root = document.documentElement;
const systemDark = window.matchMedia('(prefers-color-scheme: dark)');
const currentTheme = () => root.dataset.theme ?? (systemDark.matches ? 'dark' : 'light');

function showTheme() {
  const dark = currentTheme() === 'dark';
  document.querySelectorAll('[data-theme-toggle]').forEach((b) => {
    b.setAttribute('aria-pressed', String(dark));
    b.setAttribute('title', dark ? 'Switch to the light theme' : 'Switch to the dark theme');
  });
}

const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');

function applyTheme(next: 'light' | 'dark') {
  root.dataset.theme = next;
  document.querySelector('meta[name="color-scheme"]')?.setAttribute('content', next);
  document.cookie = `feather_theme=${next}; path=/; max-age=31536000; samesite=lax${location.protocol === 'https:' ? '; secure' : ''}`;
  showTheme();
}

// The whole page crossfades to the new theme (no abrupt jump in brightness) where View Transitions exist.
document.addEventListener('click', (e) => {
  const target = e.target instanceof Element ? e.target : null;
  if (!target?.closest('[data-theme-toggle]')) return;
  const next = currentTheme() === 'dark' ? 'light' : 'dark';
  if (document.startViewTransition && !reducedMotion.matches) document.startViewTransition(() => applyTheme(next));
  else applyTheme(next);
});
systemDark.addEventListener('change', showTheme);
showTheme();

// ---------- phone menu ----------
// Without JavaScript the menu link opens the sidebar through :target.

const menuButton = document.querySelector<HTMLElement>('[data-menu-open]');
const sidebar = document.getElementById('sidebar');

function setMenu(open: boolean) {
  document.body.classList.toggle('menu-open', open);
  menuButton?.setAttribute('aria-expanded', String(open));
  if (open) sidebar?.querySelector<HTMLElement>('nav a')?.focus();
  else menuButton?.focus({ preventScroll: true });
}

document.addEventListener('click', (e) => {
  const target = e.target instanceof Element ? e.target : null;
  if (target?.closest('[data-menu-open]')) {
    e.preventDefault();
    setMenu(true);
  } else if (target?.closest('[data-menu-close]')) {
    e.preventDefault();
    setMenu(false);
  } else if (document.body.classList.contains('menu-open') && target && !sidebar?.contains(target)) setMenu(false);
});
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && document.body.classList.contains('menu-open')) setMenu(false);
});

// ---------- tabs (Settings) ----------
// Each tab links to its panel, so without JavaScript all panels show and the tabs jump to them.

// The selected tab sits on a paper pill (.tabs-indicator) that slides to the next tab; it jumps into
// place the first time, then moves (.is-moving adds the transition, forms.css).

document.querySelectorAll<HTMLElement>('[data-tabs]').forEach((list) => {
  const tabs = [...list.querySelectorAll<HTMLAnchorElement>('[role="tab"]')];
  const panels = tabs.map((t) => document.getElementById(t.getAttribute('aria-controls') ?? '')).filter((p) => p !== null);
  const indicator = list.appendChild(Object.assign(document.createElement('span'), { className: 'tabs-indicator' }));
  indicator.setAttribute('aria-hidden', 'true');

  function placeIndicator(tab: HTMLElement, animate: boolean) {
    indicator.classList.toggle('is-moving', animate);
    indicator.style.width = `${tab.offsetWidth}px`;
    indicator.style.transform = `translateX(${tab.offsetLeft}px)`;
  }

  function select(id: string, focus = false, animate = true) {
    tabs.forEach((tab) => {
      const on = tab.getAttribute('aria-controls') === id;
      tab.setAttribute('aria-selected', String(on));
      tab.tabIndex = on ? 0 : -1;
      if (on) {
        tab.scrollIntoView({ block: 'nearest', inline: 'nearest' });
        placeIndicator(tab, animate);
      }
      if (on && focus) tab.focus();
    });
    panels.forEach((panel) => (panel.hidden = panel.id !== id));
  }

  /** The panel holding an element (a field, an anchor like #logo), or null. */
  const panelOf = (el: Element | null) => (el?.closest('[role="tabpanel"]') as HTMLElement | null) ?? null;

  function fromLocation() {
    const target = location.hash.length > 1 ? document.getElementById(decodeURIComponent(location.hash.slice(1))) : null;
    const invalid = document.querySelector('[role="tabpanel"] [aria-invalid="true"]');
    return panelOf(target)?.id ?? panelOf(invalid)?.id ?? panels[0]?.id ?? '';
  }

  list.addEventListener('click', (e) => {
    const tab = e.target instanceof Element ? e.target.closest<HTMLAnchorElement>('[role="tab"]') : null;
    if (!tab) return;
    e.preventDefault();
    const id = tab.getAttribute('aria-controls') ?? '';
    select(id);
    history.replaceState(null, '', `#${id}`);
  });
  list.addEventListener('keydown', (e) => {
    const index = tabs.findIndex((t) => t === document.activeElement);
    if (index < 0) return;
    const next = { ArrowRight: index + 1, ArrowLeft: index - 1, Home: 0, End: tabs.length - 1 }[e.key];
    if (next === undefined) return;
    e.preventDefault();
    const tab = tabs[(next + tabs.length) % tabs.length];
    if (tab) select(tab.getAttribute('aria-controls') ?? '', true);
  });
  // A required field on a hidden tab: show its tab so the browser can point at it.
  document.addEventListener(
    'invalid',
    (e) => {
      const panel = panelOf(e.target instanceof Element ? e.target : null);
      if (panel?.hidden) select(panel.id);
    },
    true,
  );
  window.addEventListener('hashchange', () => select(fromLocation()));
  list.classList.add('is-ready');
  select(fromLocation(), false, false);
  // Fonts change the tabs' widths once they load; the pill follows without animating.
  void document.fonts.ready.then(() => select(fromLocation(), false, false));
});
