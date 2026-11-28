# ADR-0011: server-only secrets without the `server-only` package

- **Status:** accepted (2026-10-13, decided in Phase 0/1; ADR written
  2026-10-25, Phase 7 doc pass — the pattern was implemented and tested
  across every phase, only its written record was owed)
- **Decider:** yassine808 + agent, per PLAN §10 item 11 ("Server-only
  secrets pattern (`import "server-only"`, env validation with Zod)")

## Context

A multi-tenant SaaS has exactly two kinds of environment values: public
ones the browser must know (`NEXT_PUBLIC_SUPABASE_URL`, the publishable
key, the site URL) and secrets that must never reach it (Supabase
service-role key, Stripe secret, Resend API key, SMTP URL). Two failure
modes to design against:

1. a secret read through a code path that ends up in the client bundle —
   it compiles fine and leaks at runtime;
2. a missing/mis-typed public var that surfaces as an opaque
   `undefined.supabase.auth…` crash three layers from the cause.

`import "server-only"` solves (1) by throwing at build time when a
client-reachable module pulls the file in — but it means adding the
`server-only` package for one guarantee.

## Decision

**Validation by Zod where it is cheap, by construction where it matters,
and a CI gate over all of it.**

- **Public vars** are parsed once by `src/lib/env.ts` (Zod, cached) and
  throw a self-explanatory `Invalid environment configuration — copy
.env.example to .env.local…` naming the offending key. Unit-tested in
  `src/lib/env.test.ts`.
- **Secrets are read at the point of use, inside route handlers and
  server code only** (Stripe webhook, `createServiceRoleClient`, the email
  transports), and each reader fails closed with an honest message when the
  var is absent (`SUPABASE_SECRET_KEY is not set — the webhook cannot
write`; missing Stripe/SMTP keys degrade to the documented
  "billing/email disabled" modes from ADR-0005/0008).
- **The `server-only` package is deliberately not a dependency.** Its
  guarantee is duplicated cheaper here: a secret lives behind a
  non-`NEXT_PUBLIC_` name, Next.js only inlines `NEXT_PUBLIC_*` at build
  time, and any attempt to read a secret from client code yields
  `undefined` in the browser rather than the value — while `check:env`
  fails the build if a secret-looking name is ever added to the public
  prefix.
- **`pnpm check:env` (`scripts/check-env-safety.mjs`) is the enforcement
  layer:** only `.env.example` is tracked; `.env*` local files are
  gitignored; secret patterns (keys, tokens, connection strings) are
  scanned out of tracked files; and the documented var list in
  `.env.example` must not drift from the vars the code reads. It runs
  locally before "done" and as CI check 4/9.

## Alternatives considered

- **`import "server-only"` everywhere:** the idiomatic Next solution, but
  it adds a dependency for a guarantee already provided by the
  `NEXT_PUBLIC_` split plus `check:env`, and it does nothing for failure
  mode (2). Rejected as redundant; revisit if a secret ever needs to be
  import-shared between server modules.
- **A central `secrets.ts` aggregator:** one place to audit, but it pulls
  every secret into a single module graph node — the module most likely
  to be imported "just for one value". Point-of-use reads keep the blast
  radius per feature. Rejected.
- **Runtime env validation on boot (e.g. a validated config loaded at
  server start):** Next's build and route handlers are separate processes
  on Vercel, so a boot-time check would validate a different process than
  the one serving. Fail-at-first-use is the honest version. Rejected.

## Consequences

- A missing secret degrades one feature with a message a user can read,
  instead of crashing the app or pretending the feature exists.
- `check:env` is load-bearing: if it is ever removed from CI, the only
  thing between a committed `.env.local` and the public repo is
  `.gitignore`. Its tests and the gitleaks pass (CI 6/9) are the second
  and third layers.
- The service-role client stays the single RLS-bypassing module in the
  repo (ADR-0005), which keeps the audit surface to one file.
