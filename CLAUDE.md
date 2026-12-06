# Feather CRM

Internal clients/projects/**proforma** tool for Dream Mero Pvt. Ltd., on Cloudflare Workers **Free** (Hono JSX + HTMX, D1/Drizzle, Cron, Brevo; sign-in with emailed links) with files in **self-hosted Garage** (S3 API) on our Coolify VPS. No R2: we keep no payment method on Cloudflare. Design, schema, algorithms and milestones: [PLAN.md](PLAN.md). Read the PLAN.md section for the area you touch before changing it.

## Working agreement

- Work milestone by milestone (PLAN.md §15). For each one, write the business-rule tests first, then implement and get `pnpm check` green. Then give a short summary with how to try it, make one commit, and wait for approval before the next milestone.
- Stack, scope or data-rule changes go to the user as a question first.
- Unclear Nepali tax rules go into the README under "confirm with our tax advisor", stated as open questions.

## Proforma, never tax invoice

Every document is a **PROFORMA INVOICE** and carries the proforma note. The words "Tax invoice" appear only in the note text and in the reconciliation fields ("Tax invoice no.", "Tax invoice date"). A test enforces this.

## Money and dates

- Money is integer **paisa**, VAT rate is **basis points** (1300), quantity is **qty_milli** (1000 = 1). All arithmetic goes through `src/domain/money.ts` (`roundHalfUp` uses BigInt). Floats appear only when formatting for display.
- Business "today" is **Nepal time** (UTC+5:45) via `todayNpt(deps.clock.now())` (`src/domain/clock.ts`); the cron and Workers run in UTC. Stored dates are ISO AD `YYYY-MM-DD`.
- `nepali-date-converter`: months are 0-indexed, and it reads local-time getters. Always go through `src/domain/fy.ts`, which passes local noon so local and UTC getters agree on the day. Its data ends at 2090-12-30 BS.

## Architecture rules

- **Ports**: `domain/`, `routes/` and `jobs/` import only `ports/`, `db/` and `domain/`. Cloudflare APIs and `adapters/` are wired in `src/platform/*` only. ESLint enforces this; the app must stay self-hostable (PLAN.md §5).
- **10 ms CPU** per request and cron run (Free plan): PDFs render in the browser (`src/pdf/render.ts`, bundled to `public/pdf.js`). Uploads are raw `PUT` bodies streamed to object storage with an explicit `length` (payload unsigned, so no hashing CPU), never multipart-parsed. The one exception is the Settings images (at most 1 MB): a small multipart form, its type checked by magic bytes in `src/domain/images.ts`. Client logos stream like project files, with the rules in `src/domain/uploads.ts` (`CLIENT_LOGOS`). To reject an upload after reading part of its body, read the rest first: answering mid-upload drops the connection and the client never sees the message. Cron work is capped per run.
- Browser code lives in `src/client/` (own tsconfig with DOM types) and is bundled by `pnpm build:client` into `public/*.js` (gitignored).
- **Design system**: [DESIGN.md](DESIGN.md). Tokens live only in `src/styles/tokens.css`; the app's CSS is `src/styles/app.css` (and its imports), bundled by `pnpm build:client` into `public/app.css` (gitignored). Page heads, breadcrumbs, status pills, figures and panels come from `src/views/ui.tsx`; no inline `style` attributes (CSP).
- The public landing page (`src/views/landing.tsx`, `src/styles/landing.css`, PLAN.md §17) runs on the design kit copied into `public/assets/`: vendor files, never edited (page CSS goes in `landing.css`, built to `public/landing.css`). Its screens are captures of a fictional firm, never real client data.
- **Immutability**: an issued invoice and its items are frozen by SQLite triggers (`drizzle/0001_triggers.sql`) as well as in code. A new `invoices` column must be added to either the frozen list or the mutable list in the trigger migration; the column-classification test fails otherwise.
- **Atomic writes** (issue/numbering, cron draft creation) use `deps.db.batch([...])`: one transaction on D1 and on libSQL. D1 rejects `BEGIN`/`COMMIT`; put the `auditEntry(...)` in the same batch as the change.
- **Migrations**: schema changes go in `src/db/schema.ts`, then `pnpm db:generate`. Triggers live in custom migrations (`drizzle-kit generate --custom`) with uppercase `BEGIN … END` (lowercase breaks on remote D1). Apply with `wrangler d1 migrations apply`.
- Object keys: `projects/{projectId}/{ulid}-{filename}`, `invoices/{FY}/{number}.pdf`, `settings/{logo|signature|stamp|payment-qr}.{png|jpg}`, `clients/{clientId}/logo-{ulid}.{png|jpg}` (a new key per upload, the old object deleted). Garage ignores `If-None-Match`, so write-once objects are guarded by a database claim first (PLAN.md §9), never by the storage alone.
- Local storage: `docker compose -f docker-compose.dev.yml up -d` starts Garage with the dev keys from `.dev.vars.example`; `pnpm s3:smoke` checks any S3 endpoint with the app's adapter.

## Commands

- `pnpm check`: typecheck + lint + tests (run before every commit).
- `pnpm dev`: local dev. Add yourself with `pnpm user:add you@example.com --admin --local`, then sign in at `/sign-in`: with `ENVIRONMENT=development` and a `localhost` `APP_URL` (as in `.dev.vars.example`), the link is shown on the page and no email is sent. Never set `ENVIRONMENT` in `wrangler.jsonc`. The CSRF check compares `Origin` with `APP_URL`, and `wrangler dev` rewrites `Origin` to `dev.host` (`localhost:8787`), so keep `APP_URL=http://localhost:8787` locally even on another port.
- `pnpm user:add <email> [--admin] (--local | --remote)`: add or reactivate a user (the first admin).
- Tests run inside workerd via `@cloudflare/vitest-plugin` (the renamed `vitest-pool-workers`); migrations from `drizzle/` are applied in `test/setup.ts`.
- After changing `wrangler.jsonc` bindings or vars, run `pnpm cf-typegen` and commit `worker-configuration.d.ts`.
