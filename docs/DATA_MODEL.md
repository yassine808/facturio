# DATA_MODEL.md — Facturio

The **migrations in `supabase/migrations/` are the source of truth**; this
document is the human-readable consolidation PLAN §5 asked for. If the two
ever disagree, the migration wins and this file is the bug.

Last consolidated: 2026-10-25 (Phase 7) — 15 migrations, 16 tables, all of
them covered by pgTAP files in `supabase/tests/database/`.

---

## 1. The one rule everything follows

**Shared database, one row-level fence.** Every tenant row carries
`org_id`, every table has RLS enabled with default deny, and each operation
gets exactly one policy that ends in `is_org_member(org_id)` (or a helper
built on it). There is no query path in the app that skips the fence: the
proxy only refreshes the session, server actions re-check roles, and RLS is
the last line that actually refuses.

```
auth.users ──1:1── profiles
                     │
                     ├──── memberships ──── organizations ──1:1── subscriptions
                     │                            │                  (free|pro, Stripe-owned)
                     ├──── platform_admins        ├──── audit_logs          (append-only)
                     │                            ├──── clients ──┐
                     │                            │               ├──── invoices ──┬── invoice_items
                     │                            │               │                 └── payments
                     │                            │               └── share_links (public door)
                     │                            └──── invitations
                     │
                     └──── platform_audit_logs    (platform scope, not tenant scope)

ops (invisible to the app): invoice_counters · stripe_events · rate_limits
```

---

## 2. Identity

| Table             | Key columns                                     | RLS / grants                                         | Notes                                                                                                                                                 |
| ----------------- | ----------------------------------------------- | ---------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------- |
| `profiles`        | `id` → auth.users, `display_name`, `avatar_url` | select own + select same-org, insert own, update own | Born by the `on_auth_user_created` trigger on every signup (including invitees). No delete policy.                                                    |
| `platform_admins` | `user_id` PK → profiles, `created_at`           | **zero policies**, all grants revoked                | Membership list for the `/admin` surface. Read _only_ through the definer function `is_platform_admin()`; rows are inserted by SQL, never by the app. |

## 3. Tenancy

| Table           | Key columns                                                                                               | RLS                                            | Notes                                                                                                                                                                                                                     |
| --------------- | --------------------------------------------------------------------------------------------------------- | ---------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `organizations` | `name`, `slug` (unique, `^[a-z0-9]+(-[a-z0-9]+)*$`)                                                       | select / insert / update                       | No delete policy (orgs are not deletable through the API).                                                                                                                                                                |
| `memberships`   | `(org_id, user_id)`, `role` (`owner\|admin\|member`)                                                      | select / update / delete — **no insert grant** | Rows are born by the org-creation trigger (creator = owner) or by `accept_invitation()`. `memberships_owner_backstop` refuses any change that would leave zero owners. Owner-only role changes live in the UPDATE policy. |
| `invitations`   | `email`, `token_hash` (sha256 of a 32-byte base64url token shown once), `expires_at` (7 d), `accepted_at` | select / insert / delete — no update           | Pending-only partial unique index; strict lowercase email match. Acceptance goes through the definer RPC `accept_invitation(token) → accepted \| invalid \| wrong_email`.                                                 |
| `audit_logs`    | `org_id`, `actor_id`, `action`, `target_type`, `metadata`, `created_at`                                   | select / insert — **no update/delete**         | Append-only trail written best-effort from every mutating org action; viewed by owners/admins at `/app/[orgSlug]/settings/audit`.                                                                                         |

`org_role` (enum) and the helpers `is_org_member`, `org_role`,
`has_org_role`, `share_org_with` are `SECURITY DEFINER` with an empty
`search_path`, execute revoked from PUBLIC/anon where the surface allows
it (ADR-0004).

## 4. Domain

| Table           | Key columns                                                                                                                                                                                                                        | RLS                                                             | Notes                                                                                                                                                                                                                                                                                                                     |
| --------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `clients`       | `name`, `email`, `address`, `archived_at`                                                                                                                                                                                          | select / insert / update — **no delete**                        | Archive, never delete. Composite FK target `unique (id, org_id)` is declared here for `invoices`. `clients_plan_limit` trigger caps free orgs at 3 active clients (every role, superuser included).                                                                                                                       |
| `invoices`      | `client_id`, `org_id`, `issue_date`, `due_date`, `number` (`^INV-[0-9]{4}-[0-9]{4,}$` or NULL), `status` (`draft\|sent\|paid\|void`), `tax_rate_bps`, `subtotal_minor`, `tax_minor`, `total_minor`, `currency`, `sent_at`, `notes` | select / insert / update — no delete                            | Number allocated **once**, at draft→sent, from a locked per-`(org, year)` counter row (ADR-0006); rollback returns the number. `handle_invoice_rules` owns transitions and derives overdue (`sent` + past `due_date`) — overdue is never stored. After send, status is the only editable column (header guard migration). |
| `invoice_items` | `invoice_id`, `description`, `quantity`, `unit_price_minor`, `tax_rate_bps`, `line_total`, `position`                                                                                                                              | full CRUD                                                       | Draft editing only in practice: totals are trigger-computed and frozen with the invoice.                                                                                                                                                                                                                                  |
| `payments`      | `invoice_id`, `amount_minor`, `paid_at`, `notes`                                                                                                                                                                                   | select / insert / delete — **no update**                        | Insert/delete only while the invoice is `sent`; coverage in full flips it to `paid`; settled invoices freeze payments (trigger beats every role). Corrections are delete + re-record.                                                                                                                                     |
| `share_links`   | `invoice_id`, `org_id`, `token_hash` (sha256-hex, unique), `created_by`, `expires_at` (30 d), `revoked_at`                                                                                                                         | select / insert / update(`revoked_at` column grant) — no delete | Composite FK `(invoice_id, org_id)`; `enforce_shareable_invoice` refuses links on non-sent/paid invoices. The raw token is shown once and unrecoverable from the hash, so each email send mints a fresh link.                                                                                                             |

**Money = integer minor units + ISO 4217, one rounding rule (ADR-0003):**
`line = round(qty × price)`, `subtotal = Σ lines`,
`tax = round(subtotal × bps / 10000)`, `total = subtotal + tax` — computed
by triggers (`stamp_item_line_total`, `recompute_invoice_totals`). No money
column carries an UPDATE grant for the app; no floats anywhere.

## 5. Billing (Stripe)

| Table           | Key columns                                                                                                       | RLS                          | Notes                                                                                                                                                          |
| --------------- | ----------------------------------------------------------------------------------------------------------------- | ---------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `subscriptions` | `org_id` PK, `plan` (`free\|pro`), `status`, `stripe_customer_id`, `stripe_subscription_id`, `current_period_end` | **select only**              | Born `free` by the org-bootstrap trigger. The _only_ writer is the webhook handler through the service-role client (ADR-0005) — no app code path moves a plan. |
| `stripe_events` | `id` (PK, Stripe event id), `type`, `stripe_created_at`, `received_at`                                            | **zero policies, no grants** | Idempotency ledger: processed last, so duplicate deliveries collapse on the PK and retries are safe.                                                           |

## 6. Platform & ops (not tenant-scoped)

| Table                     | Key columns                                   | RLS                                                                                                                             | Notes                                                                                                                                                                                                                      |
| ------------------------- | --------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `platform_audit_logs`     | `user_id`, `action`, `metadata`, `created_at` | select + insert policies both gated by `is_platform_admin()`; insert also requires `user_id = auth.uid()`; **no update/delete** | Append-only record of platform-admin access (each `/admin` view appends `admin.view`). Its own table because `audit_logs.org_id` is NOT NULL and a platform action belongs to no tenant.                                   |
| `rate_limits`             | `key` (PK), `window_start`, `count`           | **zero policies, all grants revoked (incl. service_role)**                                                                      | Rate-limit buckets; written only by the definer `rate_limit_hit(key, limit, window)` (atomic upsert, fail-closed caller — ADR-0007). Stale buckets are pruned opportunistically by the next hit (index on `window_start`). |
| `invoice_counters`        | `(org_id, year)`, `last_number`               | **zero policies, all grants revoked**                                                                                           | The gap-free numbering resource; locked with `FOR UPDATE` inside the transition (ADR-0006).                                                                                                                                |
| `share_links` public door | —                                             | —                                                                                                                               | `shared_invoice(token)` is a definer RPC granted **to anon only**, returning a fixed jsonb projection; revoked for `authenticated` so members read links through RLS instead (ADR-0012).                                   |

## 7. How the schema is policed

| pgTAP file                    | Covers                                                                                     |
| ----------------------------- | ------------------------------------------------------------------------------------------ |
| `000-setup`                   | test helpers (personas, GUC-scoped users), `plan(2)`                                       |
| `010-profiles`                | profile RLS matrix                                                                         |
| `020` / `030` / `040` / `050` | organizations, memberships (+ owner backstop), invitations, audit logs + helper revocation |
| `060`–`090`                   | clients, invoice numbering, items + money pipeline, payments                               |
| `100-subscriptions`           | plan bootstrap, app write denial, plan-limit trigger, ledger PK, invisible tables          |
| `110-share-links`             | anon projection matrix, shareable-status trigger, column grants, expiry                    |
| `120-rate-limits`             | invisible table, budget behavior, window reset, pruning                                    |
| `130-platform-admin`          | `is_platform_admin` / `platform_overview` matrix, append-only platform trail               |

Every assertion first switches persona (`set local role` +
`request.jwt.claims`), because the test runner is superuser and would
otherwise bypass RLS and produce false greens.

## 8. Deletion semantics, in one line each

- Clients → archived; invoices → void (never deleted).
- Memberships/invitations → removable by admins; last owner is protected.
- Organizations, audit rows, invoices, payments, settled state →
  no DELETE path through the API at all.
- `on delete cascade` exists only where the parent's disappearance makes
  the child meaningless (org → its rows; auth user → profile).
