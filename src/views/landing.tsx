// The public landing page (signed-out visitors at /) and the legal pages, built on the design kit in
// public/assets (system.css, layout.css, motion, the counter moment) with page CSS in public/landing.css.
// Deal (design skill): software page, triptych hero, nav-split, footer-columns, close-word, rhythm space,
// tonal buttons, the brand's own teal and Epilogue, the feather logo as the mark, moment counter-rolls.
// The CSP allows no inline script or style: positions live in landing.css, the head guard in landing-head.js.
import { html } from 'hono/html';
import type { Child } from 'hono/jsx';

export interface DemoFormState {
  values: Record<string, string>;
  errors: Record<string, string>;
  /** A notice over the form: the request went in, or it was refused. */
  notice?: { kind: 'sent' | 'refused'; text: string };
}

const MAIN_ACTION = 'Request a demo';
const PRICE = 'Starting from just $5 per month';
const TITLE = 'Feather CRM: proforma invoicing for firms in Nepal';
const DESCRIPTION =
  'Clients, projects and numbered proformas with 13% VAT and Bikram Sambat fiscal years, for service firms in Nepal.';

const shot = (name: string) => `/images/landing/${name}.webp`;

/** Each screen's own size (width and height on every img, so nothing shifts while it loads). */
const SIZE: Record<string, readonly [number, number]> = {
  'app-list': [1440, 900],
  'app-proforma': [1100, 1011],
  'demo-settings': [1000, 658],
  'faq-numbering': [1000, 484],
  'hero-audit': [760, 797],
  'hero-chart': [1240, 538],
  'hero-clients': [560, 525],
  'hero-figures': [600, 226],
  'hero-proforma': [760, 698],
  'menu-dashboard': [640, 278],
  'menu-proforma': [640, 244],
  'menu-vat': [640, 267],
  'pricing-projects': [1260, 693],
  'tab-audit': [1000, 1245],
  'tab-dashboard': [1260, 926],
  'tab-issue': [1260, 926],
  'tab-recurring': [1260, 1112],
};

/** A screen at its own size, with smaller copies (`name-<w>.webp`) the browser picks from by `sizes`. */
function Img(p: {
  name: string;
  alt: string;
  smaller?: readonly number[];
  sizes?: string;
  class?: string;
  eager?: boolean;
  /** On the first screen, but not the main picture. */
  soon?: boolean;
}) {
  const [w, h] = SIZE[p.name] ?? [0, 0];
  const set = p.smaller?.length
    ? [...p.smaller.map((x) => `${shot(`${p.name}-${x}`)} ${x}w`), `${shot(p.name)} ${w}w`].join(', ')
    : undefined;
  return (
    <img
      class={p.class}
      src={shot(p.name)}
      srcset={set}
      sizes={set ? p.sizes : undefined}
      width={w}
      height={h}
      alt={p.alt}
      loading={p.eager || p.soon ? undefined : 'lazy'}
      fetchpriority={p.eager ? 'high' : undefined}
    />
  );
}

/** A screen with a 640px copy, and optionally a portrait capture of the same screen (`-tall`) up to the width `tall` names. */
function Shot(p: { name: string; alt: string; tall?: string }) {
  const img = <Img name={p.name} alt={p.alt} smaller={[640]} sizes="(max-width: 1023px) 100vw, 50vw" />;
  if (!p.tall) return img;
  return (
    <picture>
      <source media={p.tall} srcset={shot(`${p.name}-tall`)} />
      {img}
    </picture>
  );
}

function Logo(p: { lazy?: boolean }) {
  return (
    <a class="nav__logo" href="/#top">
      <img class="logo-mark" src="/images/feather-mark.png" alt="" width="28" height="28" loading={p.lazy ? 'lazy' : undefined} />
      <span class="logo-name">Feather CRM</span>
    </a>
  );
}

function Arrow() {
  return (
    <svg class="m-arrow" viewBox="0 0 12 12" aria-hidden="true">
      <path class="m-arrow__stem" d="M1 6h8" />
      <path class="m-arrow__head" d="M4.5 2.5 8 6l-3.5 3.5" />
    </svg>
  );
}

function Head(p: { title: string; description: string; home: boolean }) {
  return (
    <head>
      <meta charset="utf-8" />
      <meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover" />
      <title>{p.title}</title>
      <meta name="description" content={p.description} />
      <meta property="og:type" content="website" />
      <meta property="og:title" content={p.title} />
      <meta property="og:description" content={p.description} />
      <meta property="og:image" content="/images/landing/share.jpg" />
      <meta name="twitter:card" content="summary_large_image" />
      <link rel="icon" href="/favicon.png" type="image/png" />
      <link rel="apple-touch-icon" href="/apple-touch-icon.png" />
      <meta name="theme-color" content="#f3f6f5" />
      {/* <link rel="canonical" href="https://the production domain/"> once the domain is final */}
      <meta name="site-kind" content="software" />
      <meta name="page-type" content="software" />
      <link rel="preload" href="/vendor/epilogue.woff2" as="font" type="font/woff2" crossorigin="anonymous" />
      <link rel="stylesheet" href="/assets/system.css" />
      <link rel="stylesheet" href="/assets/ui/cards.css" />
      <link rel="stylesheet" href="/assets/motion/motion.css" />
      <link rel="stylesheet" href="/assets/backgrounds/backgrounds.css" />
      <link rel="stylesheet" href="/assets/layout/layout.css" />
      <link rel="stylesheet" href="/assets/icons/icon.css" />
      <link rel="stylesheet" href="/landing.css" />
      <script src="/landing-head.js"></script>
      <script src="/assets/backgrounds/backgrounds.js"></script>
      {p.home && (
        <>
          <link rel="modulepreload" href="/assets/moments/moments.js" />
          <link rel="modulepreload" href="/assets/moments/lib.js" />
          <link rel="modulepreload" href="/assets/moments/counter-rolls/moment.js" />
        </>
      )}
    </head>
  );
}

function Nav(p: { home: boolean }) {
  const to = (id: string) => (p.home ? `#${id}` : `/#${id}`);
  return (
    <header class="nav nav--split">
      <div class="wrap nav__bar">
        <a class="skip-link" href="#top">
          Skip to content
        </a>
        <nav class="nav__links" aria-label="Main">
          <div class="nav__item">
            <a class="nav__link" href={to('product')}>
              Product{' '}
              <svg class="chev" viewBox="0 0 12 12" aria-hidden="true">
                <path
                  d="M3 4.5l3 3 3-3"
                  fill="none"
                  stroke="currentColor"
                  stroke-width="1.5"
                  stroke-linecap="round"
                  stroke-linejoin="round"
                />
              </svg>
            </a>
            <div class="nav__menu">
              <div class="wrap grid">
                <a class="menu-card span-4" href={to('product')}>
                  <div class="panel">
                    <Img class="frame__img" name="menu-proforma" alt="A proforma open in Feather CRM" />
                  </div>
                  <span class="t-card">Proformas</span>
                  <span class="t-small muted">Numbered, locked and emailed as a PDF</span>
                </a>
                <a class="menu-card span-4" href={to('features')}>
                  <div class="panel">
                    <Img class="frame__img" name="menu-dashboard" alt="The dashboard chart of issued and paid amounts" />
                  </div>
                  <span class="t-card">Dashboard</span>
                  <span class="t-small muted">What clients owe, month by month</span>
                </a>
                <a class="menu-card span-4" href={to('nepal')}>
                  <div class="panel">
                    <Img class="frame__img" name="menu-vat" alt="VAT at 13% and the total on a proforma" />
                  </div>
                  <span class="t-card">VAT and fiscal years</span>
                  <span class="t-small muted">13% VAT and Bikram Sambat numbering</span>
                </a>
              </div>
            </div>
          </div>
          <div class="nav__item">
            <a class="nav__link" href={to('features')}>
              Features
            </a>
          </div>
          <div class="nav__item">
            <a class="nav__link" href={to('pricing')}>
              Pricing
            </a>
          </div>
          <div class="nav__item">
            <a class="nav__link" href={to('faq')}>
              Questions
            </a>
          </div>
        </nav>
        <Logo />
        <div class="nav__actions">
          <a class="nav__link" href="/sign-in">
            Sign in
          </a>
          <a class="btn btn--primary" href={to('demo')}>
            {MAIN_ACTION}
          </a>
        </div>
        <button class="nav__toggle" type="button" aria-expanded="false" aria-label="Menu">
          <svg width="18" height="18" viewBox="0 0 18 18" aria-hidden="true">
            <path d="M2 5h14M2 13h14" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" />
          </svg>
        </button>
      </div>
    </header>
  );
}

function FooterLinks(p: { home: boolean }) {
  const to = (id: string) => (p.home ? `#${id}` : `/#${id}`);
  return (
    <div class="closing__links">
      <div class="grid">
        <div class="span-4 stack-4">
          <Logo lazy />
          <p class="footer__lede">Feather CRM is made by Dream Mero Pvt. Ltd. in Pokhara, Nepal.</p>
        </div>
        <div class="span-3 start-7 footer__col">
          <h3>Product</h3>
          <ul>
            <li>
              <a href={to('product')}>Proformas</a>
            </li>
            <li>
              <a href={to('features')}>Features</a>
            </li>
            <li>
              <a href={to('pricing')}>Pricing</a>
            </li>
            <li>
              <a href={to('faq')}>Questions</a>
            </li>
          </ul>
        </div>
        <div class="span-3 footer__col">
          <h3>Company</h3>
          <ul>
            <li>
              <a href="/sign-in">Sign in</a>
            </li>
            <li>
              <a href={to('demo')}>Demo</a>
            </li>
            <li>
              <a href="/privacy">Privacy</a>
            </li>
            <li>
              <a href="/terms">Terms</a>
            </li>
          </ul>
        </div>
      </div>
      <div class="footer__legal">
        <span>&copy; 2026 Dream Mero Pvt. Ltd.</span>
        <div class="socials"></div>
      </div>
    </div>
  );
}

function Scripts() {
  return (
    <>
      <script type="module" src="/assets/system.js"></script>
      <script type="module" src="/assets/motion/motion.js"></script>
      <script type="module" src="/assets/layout/layout.js"></script>
    </>
  );
}

function Hero() {
  return (
    <section class="hero hero--triptych" data-enter aria-labelledby="hero-h">
      <div class="wrap">
        <div class="hero-text grid hero__grid">
          <div class="span-3">
            <h1 id="hero-h">Proforma CRM for Nepali firms</h1>
            <p class="hero__lead">
              Clients, projects and numbered proformas in one place, with 13% VAT and Bikram Sambat fiscal years worked out for
              you.
            </p>
          </div>
          <div
            class="ly-collage span-6 start-4"
            role="img"
            aria-label="Feather CRM screens: a proforma with its totals, the dashboard chart of issued and paid amounts, and the audit log"
          >
            <div class="ly-collage__set is-on">
              <div class="ly-piece pc-doc">
                <Img name="hero-proforma" alt="" eager smaller={[240, 480]} sizes="(max-width: 1023px) 92vw, 370px" />
              </div>
              <div class="ly-piece pc-card pc-totals">
                <span class="pc-label">PI-2083-84-0012 · Saathi Handicrafts</span>
                <dl>
                  <div>
                    <dt>Taxable</dt>
                    <dd>78,000.00</dd>
                  </div>
                  <div>
                    <dt>VAT 13%</dt>
                    <dd>10,140.00</dd>
                  </div>
                  <div class="pc-total">
                    <dt>Total, NPR</dt>
                    <dd>88,140.00</dd>
                  </div>
                </dl>
              </div>
              <div class="ly-piece pc-card pc-mail">
                <span class="pc-label">Emailed with the PDF attached</span>
                <strong>PI-2083-84-0012.pdf</strong>
                <span class="pc-note">To Saathi Handicrafts · Dec 2, 2026</span>
              </div>
              <div class="ly-piece pc-card pc-status">
                <span class="pc-label">Due date</span>
                <strong>Jan 1, 2027</strong>
                <span class="pc-pill">Sent</span>
              </div>
            </div>
            <div class="ly-collage__set" aria-hidden="true">
              <div class="ly-piece pc-chart">
                <Img name="hero-chart" alt="" soon smaller={[240, 480]} sizes="(max-width: 1023px) 85vw, 580px" />
              </div>
              <div class="ly-piece pc-figures">
                <Img name="hero-figures" alt="" soon smaller={[240, 480]} sizes="(max-width: 1023px) 44vw, 300px" />
              </div>
              <div class="ly-piece pc-card pc-owed">
                <span class="pc-label">Outstanding</span>
                <strong>NPR 2,98,885.00</strong>
                <span class="pc-note">4 unpaid proformas</span>
              </div>
            </div>
            <div class="ly-collage__set" aria-hidden="true">
              <div class="ly-piece pc-audit">
                <Img name="hero-audit" alt="" soon smaller={[240, 480]} sizes="(max-width: 1023px) 48vw, 340px" />
              </div>
              <div class="ly-piece pc-card pc-next">
                <span class="pc-label">Recurring draft</span>
                <strong>Monthly maintenance</strong>
                <span class="pc-note">Lakeside Bakery · drafted Dec 13</span>
              </div>
              <div class="ly-piece pc-clients">
                <Img name="hero-clients" alt="" soon smaller={[240, 480]} sizes="(max-width: 1023px) 30vw, 215px" />
              </div>
            </div>
          </div>
          <div class="span-3 start-10 hero__cta">
            <a class="btn btn--primary" href="#demo">
              {MAIN_ACTION}
            </a>
          </div>
        </div>
      </div>
    </section>
  );
}

function Product() {
  return (
    <section class="section" id="product" aria-labelledby="product-h">
      <div class="wrap">
        <div class="grid">
          <h2 id="product-h" class="span-5">
            Every client and proforma in one window
          </h2>
          <div class="span-6 start-7 stack-4">
            <p>
              Pick a client, draft the proforma, issue it. Feather CRM gives it the next number, such as PI-2083-84-0012, and
              locks it from then on.
            </p>
            <a class="link" href="#features">
              See the four daily jobs
            </a>
          </div>
        </div>
        <div
          class="app-shot fill ui"
          role="img"
          aria-label="The proformas list beside an issued proforma for Saathi Handicrafts, with VAT at 13% and the total in words"
        >
          <div class="app-shot__pane app-shot__pane--list">
            <Img name="app-list" alt="" />
          </div>
          <div class="app-shot__pane app-shot__pane--open">
            <Img name="app-proforma" alt="" smaller={[640]} sizes="(max-width: 1023px) 90vw, 700px" />
          </div>
        </div>
      </div>
    </section>
  );
}

function Nepal() {
  return (
    <section class="section" id="nepal" aria-labelledby="nepal-h">
      <div class="wrap">
        <div class="section-head">
          <h2 id="nepal-h">
            Built for Nepal's VAT and calendar.{' '}
            <span class="muted">Numbers follow the fiscal year from Shrawan 1, such as PI-2083-84-0001.</span>
          </h2>
        </div>
        <dl class="stats nepal-stats" data-moment="counter-rolls">
          <div>
            <dt class="t-small muted">VAT worked out on every proforma, to the paisa, and printed with the total in words</dt>
            <dd class="t-stat">13%</dd>
          </div>
          <div>
            <dt class="t-small muted">clients or projects brought in from one CSV file, all or none</dt>
            <dd class="t-stat">500</dd>
          </div>
          <div>
            <dt class="t-small muted">months of issued and paid amounts on the dashboard chart</dt>
            <dd class="t-stat">12</dd>
          </div>
        </dl>
        <ul class="nepal-rules">
          <li>Dates print in AD, in BS, or both</li>
          <li>Amounts group as lakh and crore</li>
          <li>Issued proformas cannot be edited or deleted</li>
        </ul>
      </div>
    </section>
  );
}

const TABS = [
  {
    id: 'issue',
    label: 'Issue',
    text: 'Issuing takes the next number for the fiscal year and locks the proforma. The PDF is made in your browser and emailed from Feather CRM.',
    screen: 'tab-issue',
    alt: 'An issued proforma with its Send, Mark paid and Download PDF actions',
  },
  {
    id: 'repeat',
    label: 'Recurring',
    text: 'Set a monthly, quarterly or yearly schedule once. Each morning Feather CRM drafts the proformas that are due, for you to check and issue.',
    screen: 'tab-recurring',
    alt: 'Recurring schedules with their next draft dates',
  },
  {
    id: 'owed',
    label: 'Dashboard',
    text: 'The dashboard shows what clients owe, what is past due, and twelve months of issued and paid amounts side by side.',
    screen: 'tab-dashboard',
    alt: 'The dashboard with outstanding and overdue figures and the monthly chart',
  },
  {
    id: 'check',
    label: 'Audit log',
    text: 'Every issue, payment, edit and sign-in goes into the audit log with who did it and when. Filter it by person, record or action.',
    screen: 'tab-audit',
    alt: 'The audit log as a timeline with tags and times',
  },
] as const;

function Features() {
  return (
    <section class="section" id="features" aria-labelledby="features-h">
      <div class="wrap">
        <div class="grid">
          <div class="span-5">
            <div class="section-head">
              <h2 id="features-h">
                The work around each proforma. <span class="muted">Each job has its own screen.</span>
              </h2>
            </div>
            <div class="tabs" role="tablist" aria-label="Jobs">
              {TABS.map((t, i) => (
                <button
                  class="tab"
                  type="button"
                  role="tab"
                  id={`tab-${t.id}`}
                  aria-selected={i === 0 ? 'true' : 'false'}
                  aria-controls={`panel-${t.id} screen-${t.id}`}
                >
                  {t.label}
                </button>
              ))}
            </div>
            {TABS.map((t, i) => (
              <div class="tab-panel" role="tabpanel" id={`panel-${t.id}`} aria-labelledby={`tab-${t.id}`} hidden={i > 0}>
                <p>{t.text}</p>
              </div>
            ))}
          </div>
          <div class="frame frame--split span-6 start-7 tour-frame">
            {TABS.map((t, i) => (
              <div class="tour-screen" id={`screen-${t.id}`} hidden={i > 0}>
                <Img name={t.screen} alt={t.alt} smaller={[640]} sizes="(max-width: 1023px) 100vw, 50vw" />
              </div>
            ))}
          </div>
        </div>
      </div>
    </section>
  );
}

const QUESTIONS = [
  [
    'Does Feather CRM replace my accounting software?',
    'No. It makes proformas only. When a client pays, you record the Tax invoice no. and Tax invoice date from your accounting software.',
  ],
  [
    'How are proformas numbered?',
    'Each fiscal year starts its own series, such as PI-2083-84-0001. You can set the prefix and raise the next number in Settings.',
  ],
  [
    'Can I bring my client list?',
    'Yes. Import clients and projects from a CSV file, up to 500 rows at a time, and export clients, projects and proformas the same way.',
  ],
  [
    'Does it send the proforma to my client?',
    'Yes. Issue it, then send it by email from Feather CRM with the PDF attached. The send is recorded on the proforma.',
  ],
  [
    'What about monthly retainers?',
    'Set a monthly, quarterly or yearly schedule on a project. Feather CRM drafts the proforma on the day, and you check and issue it.',
  ],
] as const;

function Faq() {
  return (
    <section class="section" id="faq" aria-labelledby="faq-h">
      <div class="wrap">
        <div class="grid">
          <div class="span-5 faq-copy">
            <h2 id="faq-h">Questions firms ask first</h2>
            <div class="frame faq-frame">
              <Shot
                name="faq-numbering"
                tall="(max-width: 639px)"
                alt="Proforma numbering in Settings: the next number of each fiscal year"
              />
            </div>
          </div>
          <div class="faq span-6 start-7">
            {QUESTIONS.map(([q, a]) => (
              <div class="faq__item">
                <h3>{q}</h3>
                <p>{a}</p>
              </div>
            ))}
          </div>
        </div>
      </div>
    </section>
  );
}

function Pricing() {
  return (
    <section class="section" id="pricing" aria-labelledby="pricing-h">
      <div class="wrap">
        <div class="grid">
          <div class="span-5 stack-6">
            <h2 id="pricing-h">One plan for the whole firm</h2>
            <p class="price">
              <span class="muted">Starting from just</span>
              <span class="t-stat">$5</span>
              <span class="muted">per month</span>
            </p>
            <ul class="rows">
              <li>
                <span class="rows__name">Clients, projects and files</span>
              </li>
              <li>
                <span class="rows__name">Proformas with PDF and email</span>
              </li>
              <li>
                <span class="rows__name">Recurring drafts each morning</span>
              </li>
              <li>
                <span class="rows__name">Dashboard, CSV import and export</span>
              </li>
              <li>
                <span class="rows__name">Audit log and admin roles</span>
              </li>
            </ul>
            <p>
              We confirm the price for your firm by email before you start.{' '}
              <a class="link" href="#demo">
                Ask about the price
              </a>
            </p>
          </div>
          <div class="frame frame--split span-6 start-7 pricing-frame">
            <picture>
              <source media="(min-width: 1024px)" srcset={shot('pricing-projects-narrow')} />
              <Shot name="pricing-projects" alt="The projects table with search, filters, column choice, export and import" />
            </picture>
          </div>
        </div>
      </div>
    </section>
  );
}

function DemoField(p: {
  form: DemoFormState;
  name: string;
  label: string;
  type?: string;
  autocomplete?: string;
  required?: boolean;
  textarea?: boolean;
  error: string;
  full?: boolean;
}) {
  const id = `demo-${p.name}`;
  const err = p.form.errors[p.name];
  const common = {
    id,
    name: p.name,
    required: p.required,
    'aria-invalid': err ? ('true' as const) : undefined,
    'aria-describedby': `${id}-err`,
  };
  return (
    <div class={p.full ? 'field field--full' : 'field'}>
      <label for={id}>{p.label}</label>
      {p.textarea ? (
        <textarea {...common} rows={4} maxlength={1000}>
          {p.form.values[p.name] ?? ''}
        </textarea>
      ) : (
        <input {...common} type={p.type ?? 'text'} autocomplete={p.autocomplete} value={p.form.values[p.name] ?? ''} />
      )}
      <p class="field__error" id={`${id}-err`} hidden={!err}>
        {err ?? p.error}
      </p>
    </div>
  );
}

function Demo(p: { form: DemoFormState }) {
  const notice = p.form.notice;
  return (
    <section class="section" id="demo" aria-labelledby="demo-h">
      <div class="wrap">
        <div class="grid">
          <div class="span-5 stack-4 demo-copy">
            <h2 id="demo-h">A demo with your own clients and items</h2>
            <p>
              Leave your email and we write back by hand to agree a time. We set up your firm's details, then you issue a proforma
              with 13% VAT and this year's numbering.
            </p>
            <div class="frame demo-frame">
              <Shot name="demo-settings" tall="(max-width: 1023px)" alt="Settings with the firm's name, address and email" />
            </div>
          </div>
          <form
            class="form span-6 start-7"
            action="/demo"
            method="post"
            data-endpoint="/demo"
            data-sent="Your demo request is in. We reply by email."
            data-failed="Not sent. Your words are still here; try again, or try again in an hour if you sent several."
          >
            {notice && (
              <p class={`form__notice form__notice--${notice.kind}`} role="status">
                {notice.text}
              </p>
            )}
            <DemoField
              form={p.form}
              name="email"
              label="Work email"
              type="email"
              autocomplete="email"
              required
              error="Write an email address with an @, like name@company.com.np."
              full
            />
            <DemoField form={p.form} name="name" label="Your name" autocomplete="name" error="Write at most 100 characters." />
            <DemoField
              form={p.form}
              name="company"
              label="Company"
              autocomplete="organization"
              error="Write at most 120 characters."
            />
            <DemoField
              form={p.form}
              name="message"
              label="What you bill for"
              textarea
              error="Write at most 1,000 characters."
              full
            />
            <div class="field field--trap" aria-hidden="true">
              <label for="demo-website">Website</label>
              <input id="demo-website" name="website" type="text" tabindex={-1} autocomplete="off" />
            </div>
            <div class="btn-row">
              <button class="btn btn--primary" type="submit">
                {MAIN_ACTION}
              </button>
            </div>
            <p class="form__status" role="status" data-form-status></p>
            <p class="t-small muted">We reply by email, and call only if you ask.</p>
          </form>
        </div>
      </div>
    </section>
  );
}

function Closing() {
  return (
    <footer class="footer closing" id="contact" aria-labelledby="close-h">
      <div class="wrap">
        <div class="closing__cta close--word">
          <div class="section-head--split">
            <div>
              <h2 id="close-h">Your next proforma, numbered and sent</h2>
              <p class="t-lead">{PRICE}.</p>
            </div>
            <a class="btn btn--primary" href="#demo">
              {MAIN_ACTION}
              <Arrow />
            </a>
          </div>
          <p class="close__word" aria-hidden="true">
            Feather CRM
          </p>
        </div>
        <FooterLinks home />
      </div>
    </footer>
  );
}

export function LandingPage(p: { form: DemoFormState }) {
  const page = (
    <html lang="en" data-type="software" data-radius="soft" data-buttons="tonal" data-motion>
      <Head title={TITLE} description={DESCRIPTION} home />
      <body>
        <Nav home />
        <main id="top">
          <Hero />
          <Product />
          <Nepal />
          <Features />
          <Faq />
          <Pricing />
          <Demo form={p.form} />
        </main>
        <Closing />
        <Scripts />
      </body>
    </html>
  );
  return html`<!DOCTYPE html>${page}`;
}

/** Privacy and terms: a reading page on the same nav and footer, marked as a draft for legal review. */
export function LegalPage(p: { title: string; description: string; updated: string; children: Child }) {
  const page = (
    <html lang="en" data-type="software" data-radius="soft" data-buttons="tonal" data-motion>
      <Head title={`${p.title} · Feather CRM`} description={p.description} home={false} />
      <body class="legal-page">
        <Nav home={false} />
        <main id="top">
          <article class="legal wrap">
            <p class="t-label muted">Last updated {p.updated}</p>
            <h1>{p.title}</h1>
            <p class="legal__draft">
              Draft for review by our lawyer. The final text may change before Feather CRM opens to new firms.
            </p>
            {p.children}
          </article>
        </main>
        <footer class="footer legal-footer">
          <div class="wrap">
            <FooterLinks home={false} />
          </div>
        </footer>
        <Scripts />
      </body>
    </html>
  );
  return html`<!DOCTYPE html>${page}`;
}
