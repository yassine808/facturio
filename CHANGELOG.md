# Changelog

All notable changes to Facturio. Format based on
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/); versioning is
[SemVer](https://semver.org/). Each phase ships as one merge + tag
(`v0.x`), `v1.0.0` is the MVP launch.

## [Unreleased]

## [1.0.0] — 2026-11-28

### Added — Phase 7: hardening & launch prep

- **`docs/DATA_MODEL.md`** — the PLAN §5 deliverable: every table, its
  grants, its policies, the DB-enforced rules and the pgTAP file that
  polices each one.
- **ADR-0010** (lefthook) and **ADR-0011** (server-only secrets) — the
  two decisions that were implemented but never filed.
- **`CHANGELOG.md`** (this file) and production-deploy steps in the
  README (documented, not executed).
- Platform-admin bootstrap instructions (README).
- **End-to-end tenant journey** (`e2e/tenant-flow.spec.ts`): a run-unique
  confirmed account (Auth admin API, local-only service key in CI) signs
  in, creates an organization, a client and an invoice, sends it, mints a
  share link, opens the public page in a clean context, downloads the PDF
  and revokes the link. This also covers the create-org
  `INSERT`-without-`RETURNING` path that only a real authenticated write
  reproduces.

### Security

- Release gate on the merged tree: 9/9 CI checks (migrations from
  scratch, pgTAP, production build, Playwright + axe) and
  `pnpm audit --prod` reports no known production vulnerabilities. The
  full audit has one dev-only `minimatch` moderate (ESLint tooling,
  patched upstream at >=11.0.1) with no production path.
- Caller-controlled inputs no longer reach backtracking-prone regexes:
  share-token padding and trailing-slash stripping use linear operations.

## [0.6.0] — 2026-11-28

### Added — Phase 6: admin & observability

- **Platform admin dashboard** at `/admin` (read-only): platform-wide
  counts (orgs, members, active clients, invoices, Pro/past-due
  subscriptions, active share links), the ten newest organizations, and
  the access trail. Guarded by a `platform_admins` membership check that
  answers 404 for everyone else and 42501 at the RPC.
- **Access audited**: every `/admin` view appends to the new append-only
  `platform_audit_logs` (insert-own-row only, no update/delete), and the
  trail renders on the page itself.
- **Usage page** at `/app/[orgSlug]/settings/usage`: plan meters read
  live from RLS-scoped rows — active clients vs the free-plan limit
  (the same trigger the database enforces), members, invoices, active
  share links.
- **Audit trail viewer** at `/app/[orgSlug]/settings/audit` for
  owners/admins (404 for plain members), newest-first with actor,
  target and metadata.
- Dashboard links to Usage (all members) and Audit trail (admins).
- Rate-limit bucket pruning: stale rows are swept opportunistically by
  the next `rate_limit_hit` call — the ADR-0007 backlog item, no cron.

### Security

- Dependency audit: `next` 16.4.0 → 16.4.6 (RCEs in image optimization
  with SVG and typed-array `use cache`, App Router server-action DoS, and
  the later cache/cookie disclosure advisories) and `nodemailer` 10.1.0 →
  10.2.1 (three addressparser moderates). `pnpm audit --prod` reports no
  known production vulnerabilities; one dev-only `minimatch` moderate
  (ESLint tooling) is tracked until its upstream range allows the patch.
- Platform-admin RPCs revoke EXECUTE from `anon` explicitly: Supabase's
  default privileges grant it on every new function, so revoking from
  `PUBLIC` alone left an anonymous surface. The pgTAP matrix now asserts
  the refusal instead of a silent `false`.
- Full security pass over the Phase 6 surfaces: grants precede RLS (the
  update/delete revoke is explicit, not inherited), anon has no grant on
  the platform trail, and no new path can read across tenants.

## [0.5.0] — 2026-10-25

### Added — Phase 5: delivery

- **Invoice PDF** (`@react-pdf/renderer`) served from a session-gated GET
  route; the session cookie is the whole credential.
- **Email delivery**: transport chosen by config (Resend → SMTP/Mailpit →
  honest disabled mode), HTML-escaped rendering, PDF attached, editable
  validated recipient prefilled from the client.
- **Public share links**: 43-char token shown once, sha256-hex at rest,
  30-day expiry, per-link revocation, a cookieless anon page rendering a
  fixed jsonb projection through the anon-only `shared_invoice` RPC, and
  a fail-closed rate limiter (30 req/60 s per token+IP) resolved in
  `proxy.ts`.
- ADRs 0007–0009, 0012; hosted Supabase project wired up and the demo
  workspace seeded; README rebuilt around product screenshots.

## [0.4.0] — 2026-10-14

### Added — Phase 4: billing

- Stripe Checkout and Customer Portal (owner/admin only), the billing
  page with plan status, usage and limits.
- Webhook pipeline `/api/webhooks/stripe`: raw-body signature
  verification, a pure event processor behind a writer interface, and
  `stripe_events` as the idempotency ledger — Stripe is the only writer
  of `subscriptions` (ADR-0005).
- Free-plan limit (3 active clients) enforced by a database trigger;
  `platform_admins` table created (no surface yet).
- `scripts/create-stripe-price.mjs` (lookup key `pro_monthly`).

## [0.3.0] — 2026-10-13

### Added — Phase 3: core domain

- Clients (archive-not-delete), invoices with dynamic line editor, gap-free
  per-org numbering from a locked counter (ADR-0006), status transitions
  (send/void/mark paid), payments with automatic paid-flip, dashboard
  metrics grouped per currency.
- Money as integer minor units with one trigger-computed rounding rule
  (ADR-0003); sent invoices freeze everything but their status.

## [0.2.0] — 2026-10-13

### Added — Phase 2: tenancy & roles

- Organizations, memberships, roles (owner/admin/member), expiring
  single-use invitation links, org switcher, onboarding.
- RLS on every tenant table with `org_id` scoping, SECURITY DEFINER
  helpers (ADR-0004), last-owner protection, append-only `audit_logs`.

## [0.1.0] — 2026-10-13

### Added — Phase 1: foundation

- Next.js 16 App Router scaffold (`proxy.ts`), TypeScript strict,
  Tailwind v4, dark theme, lefthook + commitlint.
- Auth flows: signup with email confirmation, login, logout, forgot/reset
  password; protected `/app` shell; `/api/health`.
- `profiles` migration + RLS, 9-check GitHub Actions CI (lint, typecheck,
  vitest, check:env, audit, gitleaks, migrations + pgTAP, build, e2e).

[Unreleased]: https://github.com/yassine808/facturio/compare/v1.0.0...HEAD
[1.0.0]: https://github.com/yassine808/facturio/compare/v0.6...v1.0.0
[0.6.0]: https://github.com/yassine808/facturio/compare/v0.5...v0.6
[0.5.0]: https://github.com/yassine808/facturio/compare/v0.4...v0.5
[0.4.0]: https://github.com/yassine808/facturio/compare/v0.3...v0.4
[0.3.0]: https://github.com/yassine808/facturio/compare/v0.2...v0.3
[0.2.0]: https://github.com/yassine808/facturio/compare/v0.1...v0.2
[0.1.0]: https://github.com/yassine808/facturio/releases/tag/v0.1
