-- 010: platform admin surface (PLAN milestone 6, brief section 7.2).
--
-- `platform_admins` has existed since Phase 4 with no reader. This migration
-- gives the Phase 6 /admin page its two doors, both definer-side so the
-- membership table itself stays unreadable and unwritable by the app:
--
--   1. is_platform_admin()  — one boolean any server code can ask.
--   2. platform_overview()  — the only shape the admin page reads: platform
--      counts plus a short org list, assembled here because the app's own
--      client is RLS-scoped by design and must never see across tenants.
--
-- Access is recorded in the new append-only `platform_audit_logs` (insert
-- your own row, read the trail, nothing else) — the milestone gate is
-- "non-admins 404/403; access audited".

-- ---------------------------------------------------------------------
-- is_platform_admin: reads platform_admins on the caller's behalf.
-- Narrow grants, empty search_path, no anon (there is no anonymous admin
-- surface), execute revoked from PUBLIC first so nothing inherits it.
-- ---------------------------------------------------------------------

create or replace function public.is_platform_admin()
returns boolean
language sql
security definer
set search_path = ''
stable
as $$
  select exists (
    select 1 from public.platform_admins where user_id = (select auth.uid())
  )
$$;

revoke execute on function public.is_platform_admin() from anon, public;
grant execute on function public.is_platform_admin() to authenticated;

-- ---------------------------------------------------------------------
-- platform_overview: fail closed for everyone who is not a platform
-- admin (42501), and hand back a single JSON payload instead of a table
-- surface — one auditable door, exactly like shared_invoice (ADR-0012).
-- ---------------------------------------------------------------------

create or replace function public.platform_overview()
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
begin
  if v_uid is null
     or not exists (select 1 from public.platform_admins where user_id = v_uid) then
    raise exception 'not a platform administrator' using errcode = '42501';
  end if;

  return jsonb_build_object(
    'organizations', (select count(*) from public.organizations),
    'members', (select count(*) from public.memberships),
    'active_clients',
      (select count(*) from public.clients where archived_at is null),
    'invoices', (select count(*) from public.invoices),
    'pro_organizations',
      (select count(*) from public.subscriptions where plan = 'pro'),
    'past_due_subscriptions',
      (select count(*) from public.subscriptions where status = 'past_due'),
    'active_share_links',
      (select count(*) from public.share_links
        where revoked_at is null and expires_at > now()),
    'recent_organizations', (
      select coalesce(jsonb_agg(o.*), '[]'::jsonb)
      from (
        select
          org.slug,
          org.name,
          org.created_at,
          coalesce(sub.plan::text, 'free') as plan
        from public.organizations org
        left join public.subscriptions sub on sub.org_id = org.id
        order by org.created_at desc
        limit 10
      ) o
    )
  );
end;
$$;

revoke execute on function public.platform_overview() from anon, public;
grant execute on function public.platform_overview() to authenticated;

-- ---------------------------------------------------------------------
-- platform_audit_logs: append-only trail of platform-admin access.
-- Same shape as audit_logs (no UPDATE/DELETE anywhere), but its scope is
-- the platform rather than one org, so it is its own table: audit_logs
-- requires a non-null org_id and a platform action belongs to no tenant.
-- ---------------------------------------------------------------------

create table public.platform_audit_logs (
  id uuid primary key default gen_random_uuid(),
  user_id uuid references public.profiles (id) on delete set null,
  action text not null,
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

comment on table public.platform_audit_logs is
  'Append-only trail of platform-administrator access.';

create index platform_audit_logs_created_idx
  on public.platform_audit_logs (created_at desc);

alter table public.platform_audit_logs enable row level security;

-- Readable by platform admins only; every other authenticated caller gets
-- zero rows (grant present, policy filters — the Phase 2 lesson).
create policy "platform_audit_logs_select"
  on public.platform_audit_logs for select
  to authenticated
  using (public.is_platform_admin());

-- You may only append a row *about yourself*, and only if you are one.
create policy "platform_audit_logs_insert"
  on public.platform_audit_logs for insert
  to authenticated
  with check (
    user_id = (select auth.uid())
    and public.is_platform_admin()
  );

-- No UPDATE/DELETE policies: the trail is immutable through the API.

-- Supabase default privileges hand every new table to anon/authenticated/
-- service_role; revoke everything first so authenticated ends up with
-- exactly select+insert (the lesson from Phase 3: grants are checked
-- before RLS, so an inherited update grant would turn the append-only
-- promise into a silent 0-row update instead of a 42501).
revoke all on public.platform_audit_logs from anon, authenticated, service_role;
grant select, insert on public.platform_audit_logs to authenticated;
