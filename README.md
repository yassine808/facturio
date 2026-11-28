# Facturio

Multi-tenant invoice & client manager for freelancers and small teams —
portfolio project by [yassine808](https://github.com/yassine808).

**Status:** in development, phase by phase (see [`docs/PROGRESS.md`](docs/PROGRESS.md) for the
current phase and [`docs/PLAN.md`](docs/PLAN.md) for scope/architecture). Not a real
invoicing service — no warranty, MIT licensed.

![Facturio dashboard — Studio Atlas workspace](docs/screenshots/dashboard.png)

## What it does

One account can belong to several **organizations** (tenants). Inside an organization you keep
clients, draft invoices, issue them with gap-free sequential numbers, record manual payments, and
deliver invoices as a PDF, an email, or a read-only share link. A Free/Pro plan is enforced by the
database itself. Owners audit every change in their organization and watch plan usage at a glance;
platform operators get a read-only `/admin` overview whose every view is recorded.

Everything below is captured from the running app on a seeded workspace — no mockups.

## Screenshots

### Landing

![Landing page](docs/screenshots/landing.png)

### Sign in

![Login page](docs/screenshots/login.png)

### Dashboard

Outstanding / overdue / paid-this-month metrics are computed per currency from RLS-scoped rows —
mixed-currency sums would be fake numbers. Overdue is _derived_ (`sent` + past due date), never
stored, so it cannot go stale.

![Dashboard with metrics and recent invoices](docs/screenshots/dashboard.png)

### Clients

Clients are archived, never deleted: invoices reference them forever. The Free plan caps active
clients at 3, enforced by a trigger rather than by hiding a button.

![Clients directory](docs/screenshots/clients.png)

### Invoices

Drafts have no number. The number is allocated exactly once at `draft → sent` from a row-locked
per-organization, per-year counter, so the sequence is gap-free even under concurrent sends.

![Invoice list with status tabs and derived overdue badge](docs/screenshots/invoices.png)

### Invoice detail

Line totals, subtotal, tax and total are computed in the database (`line = round(qty × price)`,
`tax = round(subtotal × bps / 10000)`) in integer minor units — no floats, and no money column is
writable by the app. Once sent, the invoice freezes apart from its status.

![Invoice detail with line items, totals and payments](docs/screenshots/invoice-detail.png)

### Paid invoice

Recording payments that cover the total flips the invoice to `paid` automatically. After that the
payment history is frozen with the invoice — settled money is not edited in place.

![Paid invoice with payment history](docs/screenshots/invoice-paid.png)

### Public share link

A share link is a single anonymous, `SECURITY DEFINER` projection of one _issued_ invoice: 32
random bytes shown once, only the SHA-256 stored, 30-day expiry, revocable per link. Unknown,
expired and revoked tokens all 404 identically. The page needs no account and no cookies.

![Public read-only invoice page](docs/screenshots/share.png)

### Billing & members

![Billing: plan, usage meter and limits](docs/screenshots/billing.png)

![Members: roles and single-use invite links](docs/screenshots/members.png)

Stripe is optional: without keys the app runs in a documented "billing disabled" mode instead of
pretending (the screenshot above is that mode). Subscriptions are written **only** by the Stripe
webhook — the app's role on that table is read-only.

## Example invoice

The invoice shown above, as the database stores and the PDF renders it — `INV-2026-0003`, issued
by **Studio Atlas** to **Lumen Labs**:

| Description                            | Qty |      Unit |            Total |
| -------------------------------------- | --: | --------: | ---------------: |
| Product design retainer — October 2026 |   1 |  3,200.00 |         3,200.00 |
| Additional usability testing round     |   1 |    600.00 |           600.00 |
|                                        |     |  Subtotal |         3,800.00 |
|                                        |     |   Tax 20% |           760.00 |
|                                        |     | **Total** | **4,560.00 EUR** |

Internally those are `320000`, `60000`, `380000`, `76000`, `456000` — integer minor units plus an
ISO 4217 code, with one rounding rule (half away from zero) applied per line and again to tax.

## Stack

- **Next.js 16** (App Router, TypeScript strict, React 19) + Tailwind CSS 4
- **Supabase** (Postgres, Auth, RLS) — local via Docker, hosted on Vercel
- **Zod** at every boundary · integer minor units for all money (never floats)
- **Playwright** (e2e + axe accessibility) · **Vitest** (unit) · **pgTAP** (RLS tests)
- **Stripe** (billing, optional) · **Resend / SMTP** (delivery, optional) · `@react-pdf/renderer`
- CI: GitHub Actions — 9 checks on every push/PR

## Tenancy & security in one paragraph

Every tenant row carries `org_id`, and isolation is enforced by **Postgres RLS**: RLS on every
table, default deny, one policy per operation, plus column-level grants so a cross-tenant move
fails before a policy is even evaluated. Above that sit two more layers — `src/proxy.ts` gates
`/app/*` on a verified session (and refreshes the cookie, since Server Components cannot write
it), and every server action re-checks membership/role through `has_org_role`. Child rows use
composite foreign keys (`(invoice_id, org_id)`), so a row can never reference another tenant's
parent. See [`docs/PLAN.md`](docs/PLAN.md) §6 and the ADRs in `docs/adr/`.

## Quickstart (≤10 minutes)

Prerequisites: **Node ≥24**, **pnpm**, **Docker Desktop** (for the local database).

```bash
git clone https://github.com/yassine808/facturio.git
cd facturio
pnpm install                 # installs deps + git hooks (lefthook)
cp .env.example .env         # placeholders; .env is git-ignored
pnpm db:start                # first run pulls Docker images (~2 min)
pnpm db:env                  # writes real local keys into .env.local
pnpm db:reset                # applies migrations from scratch
pnpm dev                     # http://localhost:3000
```

Smoke check: <http://localhost:3000/api/health> returns
`{ "status": "ok", "env": "ok", "supabase": "up" }`.

Without Docker you can point the app at a hosted Supabase project instead: put its URL, publishable
key and secret key in `.env.local` (`NEXT_PUBLIC_SUPABASE_URL`,
`NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`, `SUPABASE_SECRET_KEY`), then apply the schema with
`pnpm exec supabase link --project-ref <ref>` followed by `pnpm exec supabase db push`.

## Commands to launch the app

```bash
# 1 — dependencies (once)
pnpm install

# 2 — database + keys (needs Docker Desktop; skip if you use a hosted project)
pnpm db:start          # local Postgres + Auth + Studio in Docker
pnpm db:env            # writes .env.local from the running stack
pnpm db:reset          # applies all 15 migrations (+ seed)

# 3 — run it
pnpm dev               # http://localhost:3000  (hot reload)

# 4 — production build, locally
pnpm build             # next build
pnpm start             # serves the build on http://localhost:3000

# 5 — stop the stack when you're done
pnpm db:stop
```

Useful while it runs:

```bash
curl http://localhost:3000/api/health     # { status, env, supabase, uptime_s }
```

Hosted backend instead of Docker: put `NEXT_PUBLIC_SUPABASE_URL`,
`NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`, `SUPABASE_SECRET_KEY` and
`NEXT_PUBLIC_SITE_URL` in `.env.local`, then `pnpm exec supabase link --project-ref <ref>`
and `pnpm exec supabase db push`. `.env` / `.env.local` are gitignored — never commit keys;
`pnpm check:env` fails the build if one leaks into a tracked file.

> **Email confirmations:** the local stack writes confirmation emails to its own inbox
> (<http://127.0.0.1:54324>). A hosted project without an SMTP provider cannot deliver them, so
> either configure a provider or turn on _auto-confirm_ in Authentication settings — the app already
> redirects straight into `/app` when signup returns a session.

## Verification commands

```bash
pnpm lint                    # ESLint
pnpm typecheck               # next typegen + tsc --noEmit
pnpm test                    # Vitest unit tests
pnpm check:env               # no .env tracked, env vars documented, no secret patterns
pnpm build                   # production build
pnpm test:db                 # migrations + pgTAP RLS tests (needs pnpm db:start)
pnpm test:e2e                # Playwright smoke + accessibility (builds first)
```

Order matters: `lint → typecheck → test → check:env → build`. All of these run in CI
(`.github/workflows/ci.yml`); local Windows and CI Linux are normalized via `.gitattributes`.

The pgTAP suite is the interesting one: the test runner connects as superuser and therefore
bypasses RLS, so every assertion first switches role (`set local role authenticated` + JWT claims)
before checking that reads return exactly the rows a member should see and writes are refused with
`42501`. Reads and writes are tested separately, because RLS `USING` and `WITH CHECK` fail
differently.

## Project layout

```
src/
  proxy.ts          # Next 16 middleware equivalent: session refresh + route gate + share rate limit
  app/              # routes (marketing, /login…, /app/*, /admin, /share/*, /auth/*, /api/*)
  features/         # domain logic per feature, framework-agnostic and unit-testable
  components/       # shared UI
  lib/              # env schema, logger, supabase clients
supabase/
  migrations/       # SQL migrations (RLS on every table)
  tests/database/   # pgTAP RLS tests (runner is superuser — see AGENTS.md)
e2e/                # Playwright tests
docs/               # PLAN, PROGRESS, DATA_MODEL, ADRs, screenshots
CHANGELOG.md        # release history, one version per phase
```

## Deployment (production)

Documented, not executed — the agent does not deploy. The steps, in order:

**1. Backend (Supabase)**

```bash
pnpm exec supabase link --project-ref <ref>   # the production project
pnpm exec supabase db push                    # all 15 migrations
```

- Authentication → SMTP: configure a provider so confirmation/reset emails
  deliver (or set auto-confirm for a demo, as the hosted demo does).
- Create your own user first, then make them a platform administrator
  (the `/admin` surface checks this table and 404s for everyone else):

```sql
insert into public.platform_admins (user_id)
select id from public.profiles where id = '<your-auth-user-uuid>'
on conflict (user_id) do nothing;
```

**2. Frontend (Vercel)**

Import the repo (Next.js is detected automatically) and set the env vars
from `.env.example`:

| Required                                                                                                             | Optional (documented disabled modes)                                                               |
| -------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------- |
| `NEXT_PUBLIC_SUPABASE_URL` · `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` · `NEXT_PUBLIC_SITE_URL` · `SUPABASE_SECRET_KEY` | `STRIPE_SECRET_KEY` · `STRIPE_WEBHOOK_SECRET` · `RESEND_API_KEY` · `EMAIL_SMTP_URL` · `EMAIL_FROM` |

`NEXT_PUBLIC_SITE_URL` must be the real origin — auth emails link to it.

**3. Stripe (when enabling billing)**

- Create the price once: `node scripts/create-stripe-price.mjs` (lookup key
  `pro_monthly`; no price id is ever configured by hand).
- Dashboard → Developers → Webhooks → endpoint
  `https://<your-domain>/api/webhooks/stripe`, subscribe to
  `checkout.session.completed`, `customer.subscription.updated`,
  `customer.subscription.deleted`, then copy the signing secret into
  `STRIPE_WEBHOOK_SECRET`.

**4. Ship it**

Push to `main` (CI must be green: the 9 checks), point Vercel's production
branch at `main`, then run `/api/health` and one real signup as a smoke test.

## Contributing / agents

Read [`AGENTS.md`](AGENTS.md) first — it contains the exact commands, phase-gate
workflow, and the Next 16 / Supabase / pgTAP gotchas that are easy to get wrong.

## License

MIT — see [LICENSE](LICENSE).
