// The public landing page (signed-out visitors at /) and the legal pages, built on the design kit in
// public/assets (system.css, layout.css, motion, the counter moment) with page CSS in src/styles/landing.css,
// which maps the kit's palette onto the shared tokens (src/styles/tokens.css, DESIGN.md).
// Structure after Calendly's home page: a mesh hero panel over the product, tabbed screens, a four-step row,
// a dark stats band, a split section with a picker beside a lit tile, a feature grid, the plan, the questions,
// the demo form and a dark rounded footer. Moment: counter-rolls. Buttons: solid; the secondary is outlined.
// The CSP allows no inline script or style: positions live in landing.css, the head guard in landing-head.js.
import { html } from 'hono/html';
import type { Child } from 'hono/jsx';
import { Icon, type IconName } from './icons';

export interface DemoFormState {
  values: Record<string, string>;
  errors: Record<string, string>;
  /** A notice over the form: the request went in, or it was refused. */
  notice?: { kind: 'sent' | 'refused'; text: string };
}

const MAIN_ACTION = 'Request a demo';
const PRICE = 'Starting from just NRs. 500 per month';
const MAKER = { name: 'Mero Dream', href: 'https://merodream.com' } as const;
const TITLE = 'Feather CRM: proforma invoicing for firms in Nepal';
const DESCRIPTION =
  'Clients, projects and numbered proformas with 13% VAT and Bikram Sambat fiscal years, for service firms in Nepal.';

const shot = (name: string) => `/images/landing/${name}.webp`;

/** Each screen's own size and its smaller copies (`name-<w>.webp`), captured from the app with a fictional firm. */
const SCREENS: Record<string, { size: readonly [number, number]; smaller?: readonly number[] }> = {
  'hero-app': { size: [2000, 1250], smaller: [640, 1200] },
  'tab-proformas': { size: [1600, 1000], smaller: [800] },
  'tab-clients': { size: [1600, 1000], smaller: [800] },
  'tab-recurring': { size: [1600, 1000], smaller: [800] },
  'tab-audit': { size: [1600, 1000], smaller: [800] },
  'step-draft': { size: [720, 540] },
  'step-issue': { size: [720, 540] },
  'step-send': { size: [720, 540] },
  'step-paid': { size: [720, 540] },
  'tile-numbering': { size: [1000, 630], smaller: [560] },
  'tile-proforma': { size: [1000, 1042], smaller: [560] },
  'tile-audit': { size: [1000, 1090], smaller: [560] },
  'files-folders': { size: [1400, 1141], smaller: [700] },
  'files-phone': { size: [440, 857] },
};

/** A screen at its own size (width and height on every img, so nothing shifts while it loads). */
function Img(p: { name: string; alt: string; sizes?: string; class?: string; eager?: boolean }) {
  const { size, smaller = [] } = SCREENS[p.name] ?? { size: [0, 0] as const };
  const [w, h] = size;
  const set = smaller.length
    ? [...smaller.map((x) => `${shot(`${p.name}-${x}`)} ${x}w`), `${shot(p.name)} ${w}w`].join(', ')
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
      loading={p.eager ? undefined : 'lazy'}
      fetchpriority={p.eager ? 'high' : undefined}
    />
  );
}

function Logo(p: { lazy?: boolean }) {
  return (
    <a class="nav__logo" href="/#top">
      <span class="logo-tile">
        <img
          class="logo-mark"
          src="/images/feather-mark.png"
          alt=""
          width="24"
          height="24"
          loading={p.lazy ? 'lazy' : undefined}
        />
      </span>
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
      <meta name="theme-color" content="#fbfaf7" />
      {/* <link rel="canonical" href="https://the production domain/"> once the domain is final */}
      <meta name="site-kind" content="software" />
      <meta name="page-type" content="software" />
      <link rel="preload" href="/vendor/epilogue.woff2" as="font" type="font/woff2" crossorigin="anonymous" />
      <link rel="stylesheet" href="/assets/system.css" />
      <link rel="stylesheet" href="/assets/ui/cards.css" />
      <link rel="stylesheet" href="/assets/motion/motion.css" />
      <link rel="stylesheet" href="/assets/layout/layout.css" />
      <link rel="stylesheet" href="/landing.css" />
      <script src="/landing-head.js"></script>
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

const NAV_LINKS = [
  ['product', 'Product'],
  ['steps', 'How it works'],
  ['pricing', 'Pricing'],
  ['faq', 'Questions'],
] as const;

function Nav(p: { home: boolean }) {
  const to = (id: string) => (p.home ? `#${id}` : `/#${id}`);
  return (
    <header class="nav">
      <div class="wrap nav__bar">
        <a class="skip-link" href="#top">
          Skip to content
        </a>
        <Logo />
        <nav class="nav__links" aria-label="Main">
          {NAV_LINKS.map(([id, label]) => (
            <div class="nav__item">
              <a class="nav__link" href={to(id)}>
                {label}
              </a>
            </div>
          ))}
        </nav>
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
          <p class="footer__lede footer__maker">
            <span>Made beautifully by</span>
            <a href={MAKER.href}>{MAKER.name}</a>
          </p>
        </div>
        <div class="span-3 start-7 footer__col">
          <h3>Product</h3>
          <ul>
            {NAV_LINKS.map(([id, label]) => (
              <li>
                <a href={to(id)}>{label}</a>
              </li>
            ))}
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
        <span>
          &copy; 2026 <a href={MAKER.href}>{MAKER.name}</a>
        </span>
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

/** The first screen: the words centred on a mesh panel, the app window rising out of its foot. */
function Hero() {
  return (
    <section class="hero hero--panel" data-enter aria-labelledby="hero-h">
      <div class="wrap">
        <div class="hero-text">
          <h1 id="hero-h">Proforma CRM for Nepali firms</h1>
          <p class="hero__lead">
            Clients, projects and numbered proformas in one place, with 13% VAT and Bikram Sambat fiscal years worked out for you.
          </p>
          <div class="btn-row">
            <a class="btn btn--primary" href="#demo">
              {MAIN_ACTION}
            </a>
            <a class="btn btn--secondary" href="#product">
              See the product
            </a>
          </div>
          <p class="hero__fine">{PRICE} · Sign in with an emailed link, no passwords</p>
          <div class="hero__window">
            <Img
              name="hero-app"
              eager
              sizes="(max-width: 1279px) 96vw, 1180px"
              alt="The Feather CRM dashboard: what clients owe, what is past due, drafts to review, and twelve months of issued and paid amounts"
            />
          </div>
        </div>
      </div>
    </section>
  );
}

const TABS = [
  {
    id: 'proformas',
    label: 'Proformas',
    title: 'Numbered, locked and emailed',
    text: 'Draft a proforma for a client and project, then issue it: Feather CRM gives it the next number of the fiscal year. The PDF is made in your browser and emailed from the app.',
    alt: 'The proformas list with numbers, clients, dates, totals in NPR and status',
  },
  {
    id: 'clients',
    label: 'Clients',
    title: 'Clients and their projects',
    text: "Each client's billing email, PAN, contacts and projects in one record. Bring up to 500 rows in from a CSV file, and export them the same way.",
    alt: 'The clients list with billing emails and status, and the Columns, Export and Import tools',
  },
  {
    id: 'recurring',
    label: 'Recurring',
    title: 'Retainers that draft themselves',
    text: 'Set a monthly, quarterly or yearly schedule on a project. Each morning Feather CRM drafts the proformas that are due, for you to check and issue.',
    alt: 'Recurring schedules with their frequency, next period and next draft date',
  },
  {
    id: 'audit',
    label: 'Audit log',
    title: 'Who did what, and when',
    text: 'Every issue, payment, edit, email and sign-in goes into the audit log with who did it and when. Filter it by person, record or action.',
    alt: 'The audit log as a timeline of entries with tags and times',
  },
] as const;

function Product() {
  return (
    <section class="section" id="product" aria-labelledby="product-h">
      <div class="wrap">
        <div class="section-head section-head--center">
          <h2 id="product-h">Every client and proforma in one window</h2>
        </div>
        <div class="tabs product-tabs" role="tablist" aria-label="Screens">
          {TABS.map((t, i) => (
            <button
              class="tab"
              type="button"
              role="tab"
              id={`tab-${t.id}`}
              aria-selected={i === 0 ? 'true' : 'false'}
              aria-controls={`panel-${t.id}`}
            >
              {t.label}
            </button>
          ))}
        </div>
        <div class="tour fill">
          {TABS.map((t, i) => (
            <div class="tour__panel" role="tabpanel" id={`panel-${t.id}`} aria-labelledby={`tab-${t.id}`} hidden={i > 0}>
              <div class="tour__copy">
                <h3>{t.title}</h3>
                <p>{t.text}</p>
                <a class="link" href="#demo">
                  See it with your own clients
                </a>
              </div>
              <div class="tour__screen">
                <Img name={`tab-${t.id}`} alt={t.alt} sizes="(max-width: 1023px) 92vw, 760px" />
              </div>
            </div>
          ))}
        </div>
      </div>
    </section>
  );
}

const STEPS = [
  {
    name: 'Draft',
    text: 'Pick the client and project, then add lines and rates. VAT at 13% is worked out to the paisa.',
    screen: 'step-draft',
    alt: 'A draft proforma for North Ridge Treks with its client, project, VAT and lines',
  },
  {
    name: 'Issue',
    text: 'Issuing takes the next number, such as PI-2083-84-0013, and locks the proforma for good.',
    screen: 'step-issue',
    alt: 'Proforma PI-2083-84-0013, issued, with its Open PDF and Email actions',
  },
  {
    name: 'Send',
    text: "Email the PDF to the client's billing address. Every send is kept on the proforma.",
    screen: 'step-send',
    alt: 'The email form for PI-2083-84-0013 with its recipient, subject and message',
  },
  {
    name: 'Get paid',
    text: 'Mark it paid, then note the Tax invoice no. from your accounting software.',
    screen: 'step-paid',
    alt: 'Proforma PI-2083-84-0010 marked paid on November 30, 2026',
  },
] as const;

function Steps() {
  return (
    <section class="section" id="steps" aria-labelledby="steps-h">
      <div class="wrap">
        <div class="section-head section-head--center">
          <h2 id="steps-h">From draft to paid in four steps</h2>
          <p class="t-lead">The same four steps for a one-off job and a monthly retainer.</p>
        </div>
        <ol class="steps fill">
          {STEPS.map((step, i) => (
            <li class="step">
              <div class="step__copy">
                <span class="step-num">{i + 1}</span>
                <h3 class="t-card">{step.name}</h3>
                <p>{step.text}</p>
              </div>
              <div class="step__screen">
                <Img name={step.screen} alt={step.alt} />
              </div>
            </li>
          ))}
        </ol>
      </div>
    </section>
  );
}

const FILE_POINTS = [
  'PDFs, images, Office files and archives, up to 25 MB each',
  'Every upload kept in the audit log, with who and when',
  'Open them from the office, from home or on your phone',
] as const;

/** Project files: the folders on the desk, and one project's files on a phone. */
function Files() {
  return (
    <section class="section" id="files" aria-labelledby="files-h">
      <div class="wrap">
        <div class="grid fill files">
          <div class="span-5 stack-4 files__copy">
            <h2 id="files-h">Every project's files, in its own folder</h2>
            <p class="t-lead">
              Each project gets its own folder: briefs, contracts, designs and the proformas billed for it, with the client beside
              them. Sign in from anywhere and they are there.
            </p>
            <ul class="checks">
              {FILE_POINTS.map((point) => (
                <li>{point}</li>
              ))}
            </ul>
          </div>
          <div class="span-6 start-7 lit-tile files-tile">
            <div class="files-tile__desk">
              <Img
                name="files-folders"
                alt="The projects page: each project as a folder with its client, its number of files and its proformas"
                sizes="(max-width: 1023px) 92vw, 620px"
              />
            </div>
            <div class="files-tile__phone">
              <Img name="files-phone" alt="One project's files on a phone" />
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}

function Nepal() {
  return (
    <section class="section band" id="nepal" aria-labelledby="nepal-h">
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

const TRUST = [
  {
    id: 'numbering',
    title: 'A series for each fiscal year',
    text: 'Each fiscal year from Shrawan 1 starts its own series. Set the prefix and raise the next number in Settings; a number is never used twice.',
    alt: 'Proforma numbering in Settings: the next number of each fiscal year',
  },
  {
    id: 'proforma',
    title: 'Locked once issued',
    text: 'An issued proforma and its lines cannot be edited or deleted, in the app or in the database. Duplicate it as a new draft instead.',
    alt: 'An issued proforma for Saathi Handicrafts with VAT at 13%, the total and the total in words',
  },
  {
    id: 'audit',
    title: 'Every change on the record',
    text: 'The audit log keeps each issue, send, payment and sign-in, with who did it and when.',
    alt: 'The audit log: PDFs stored, sign-ins and new drafts, with who and when',
  },
] as const;

/** A picker beside a lit tile: choosing a row brings its screen to the tile (system.js runs the tabs). */
function Trust() {
  return (
    <section class="section" id="trust" aria-labelledby="trust-h">
      <div class="wrap">
        <div class="grid fill trust">
          <div class="span-5 trust__copy">
            <h2 id="trust-h">Numbers you can stand behind</h2>
            <div class="picker" role="tablist" aria-label="Safeguards" aria-orientation="vertical">
              {TRUST.map((t, i) => (
                <button
                  class="picker__item"
                  type="button"
                  role="tab"
                  id={`trust-${t.id}`}
                  aria-selected={i === 0 ? 'true' : 'false'}
                  aria-controls={`trust-screen-${t.id}`}
                >
                  <span class="picker__title">{t.title}</span>
                  <span class="picker__text">{t.text}</span>
                </button>
              ))}
            </div>
          </div>
          <div class="span-6 start-7 lit-tile">
            {TRUST.map((t, i) => (
              <div
                class={`lit-tile__screen lit-tile__screen--${t.id}`}
                role="tabpanel"
                id={`trust-screen-${t.id}`}
                aria-labelledby={`trust-${t.id}`}
                hidden={i > 0}
              >
                <Img name={`tile-${t.id}`} alt={t.alt} sizes="(max-width: 1023px) 80vw, 480px" />
              </div>
            ))}
          </div>
        </div>
      </div>
    </section>
  );
}

const INCLUDED: readonly (readonly [IconName, string, string, string])[] = [
  ['upload', 'teal', 'CSV import and export', 'Clients and projects in, up to 500 rows at once; proformas out.'],
  ['file', 'coral', 'PDF made in your browser', 'Your logo, signature, stamp and payment QR on every page.'],
  ['inbox', 'sky', 'Email from the app', "Send the PDF to the client's billing address, with copies."],
  ['calendar', 'sun', 'AD and BS dates', 'Print dates in AD, in BS, or both, on every proforma.'],
  ['wallet', 'teal', 'Lakh and crore', 'Amounts group the Nepali way, with the total in words.'],
  ['audit', 'coral', 'Audit log', 'Every change, email and sign-in, newest first.'],
  ['users', 'sky', 'Admins and members', 'Invite your team; admins look after settings and users.'],
  ['projects', 'sun', 'A folder for each project', 'Briefs, contracts and designs kept beside the work they belong to.'],
  ['backup', 'teal', 'Nightly encrypted backups', 'Backed up every night, encrypted, and checked that it restores.'],
];

function Included() {
  return (
    <section class="section" id="included" aria-labelledby="included-h">
      <div class="wrap">
        <div class="section-head section-head--center">
          <h2 id="included-h">Everything a small firm bills with</h2>
          <p class="t-lead">One plan, every feature, for everyone in the firm.</p>
        </div>
        <ul class="included">
          {INCLUDED.map(([icon, hue, name, text]) => (
            <li class="included__item">
              <span class={`included__icon included__icon--${hue}`}>
                <Icon name={icon} size={22} />
              </span>
              <h3 class="t-card">{name}</h3>
              <p>{text}</p>
            </li>
          ))}
        </ul>
      </div>
    </section>
  );
}

function Pricing() {
  return (
    <section class="section" id="pricing" aria-labelledby="pricing-h">
      <div class="wrap">
        <div class="grid fill pricing">
          <div class="span-5 stack-4 pricing__copy">
            <h2 id="pricing-h">One plan for the whole firm</h2>
            <p class="t-lead">
              Every feature for every user in your firm. We confirm the price for your firm by email before you start.
            </p>
          </div>
          <div class="span-6 start-7 plan">
            <p class="plan__name">Feather CRM</p>
            <p class="price">
              <span class="muted">Starting from just</span>
              <span class="t-stat">NRs. 500</span>
              <span class="muted">per month</span>
            </p>
            <ul class="checks plan__checks">
              <li>Clients, projects and files</li>
              <li>Proformas with PDF and email</li>
              <li>Recurring drafts each morning</li>
              <li>Dashboard, CSV import and export</li>
              <li>Audit log, admins and members</li>
              <li>Nightly encrypted backups</li>
            </ul>
            <a class="btn btn--primary" href="#demo">
              {MAIN_ACTION}
              <Arrow />
            </a>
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
  [
    'Can my whole team use it?',
    'Yes. Add as many people as you need. Admins look after settings and users; members work with clients, projects and proformas.',
  ],
  ['How do we sign in?', 'With a link sent to your work email. There are no passwords to remember, and each link works once.'],
  [
    'Is our data backed up?',
    'Yes, every night. The database is encrypted before it is stored and each backup is checked to restore; project files and PDFs are copied too. Backups are kept for 90 days.',
  ],
] as const;

function Faq() {
  return (
    <section class="section" id="faq" aria-labelledby="faq-h">
      <div class="wrap">
        <div class="section-head">
          <h2 id="faq-h">Questions firms ask first</h2>
        </div>
        <div class="faq faq--cols">
          {QUESTIONS.map(([q, a]) => (
            <div class="faq__item">
              <h3>{q}</h3>
              <p>{a}</p>
            </div>
          ))}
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

const DEMO_STEPS = [
  'We write back by hand to agree a time.',
  "We set up your firm's details and this year's numbering.",
  'You issue a proforma for one of your own clients, with 13% VAT.',
] as const;

function Demo(p: { form: DemoFormState }) {
  const notice = p.form.notice;
  return (
    <section class="section demo-panel" id="demo" aria-labelledby="demo-h">
      <div class="wrap">
        <div class="grid fill">
          <div class="span-5 stack-4 demo-copy">
            <h2 id="demo-h">A demo with your own clients and items</h2>
            <p class="t-lead">Leave your email and we take it from there.</p>
            <ol class="demo-steps">
              {DEMO_STEPS.map((text, i) => (
                <li>
                  <span class="step-num">{i + 1}</span>
                  <span>{text}</span>
                </li>
              ))}
            </ol>
          </div>
          <form
            class="form demo-form span-6 start-7"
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

/** The close and the footer in one dark rounded panel. */
function Closing() {
  return (
    <footer class="footer closing night" id="contact" aria-labelledby="close-h">
      <div class="wrap">
        <div class="closing__cta">
          <h2 id="close-h">Your next client, project and proforma, handled.</h2>
          <div class="closing__act">
            <p class="t-lead muted">{PRICE}.</p>
            <a class="btn btn--primary" href="#demo">
              {MAIN_ACTION}
              <Arrow />
            </a>
          </div>
        </div>
        <FooterLinks home />
      </div>
    </footer>
  );
}

export function LandingPage(p: { form: DemoFormState }) {
  const page = (
    <html lang="en" data-type="software" data-radius="soft" data-buttons="solid" data-motion>
      <Head title={TITLE} description={DESCRIPTION} home />
      <body>
        <Nav home />
        <main id="top">
          <Hero />
          <Product />
          <Steps />
          <Files />
          <Nepal />
          <Trust />
          <Included />
          <Pricing />
          <Faq />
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
    <html lang="en" data-type="software" data-radius="soft" data-buttons="solid" data-motion>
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
