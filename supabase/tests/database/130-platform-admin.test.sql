-- Behavior matrix for the platform-admin surface (PLAN milestone 6):
-- `is_platform_admin` and `platform_overview` are definer doors that fail
-- closed for everyone else, `platform_admins` stays unreadable to app
-- roles, and `platform_audit_logs` is append-only with access rows that can
-- only ever be about yourself. Personas: ops (a platform administrator),
-- alice (an ordinary org owner), anon.

begin;

select plan(21);

-- ---------- static: table and function surface ----------
select ok(
  (select relrowsecurity from pg_class
    where oid = 'public.platform_audit_logs'::regclass),
  'SECURITY: RLS enabled on platform_audit_logs'
);

select ok(
  not has_table_privilege('anon', 'public.platform_audit_logs', 'select'),
  'anon has zero grants on platform_audit_logs'
);

select ok(
  not has_table_privilege('authenticated', 'public.platform_admins', 'select'),
  'SECURITY: the membership table itself stays unreadable to the app'
);

select ok(
  has_function_privilege('authenticated', 'public.is_platform_admin()', 'execute'),
  'authenticated may ask is_platform_admin'
);

select ok(
  not has_function_privilege('anon', 'public.is_platform_admin()', 'execute'),
  'there is no anonymous admin surface'
);

select ok(
  has_function_privilege('authenticated', 'public.platform_overview()', 'execute'),
  'authenticated may call platform_overview (the page enforces the rest)'
);

-- ---------- setup: one platform admin, one org owner ----------
select tests.make_user('ops');
select tests.make_user('alice');

insert into public.platform_admins (user_id)
values (tests.user_id(current_setting('test.ops_email')));

select tests.authenticate_as(current_setting('test.alice_email'));
insert into public.organizations (name, slug) values ('P6 Org', 'p6-org');
select tests.clear_authentication();

-- ---------- is_platform_admin matrix ----------
select tests.authenticate_as(current_setting('test.ops_email'));

select is(
  public.is_platform_admin(),
  true,
  'a platform_admins row makes you a platform administrator'
);

select tests.clear_authentication();
select tests.authenticate_as(current_setting('test.alice_email'));

select is(
  public.is_platform_admin(),
  false,
  'an ordinary org owner is not a platform administrator'
);

select tests.clear_authentication();
select tests.authenticate_as_anon();

select throws_ok(
  $$ select public.is_platform_admin() $$,
  '42501',
  null,
  'anon is refused by the function itself, never a false grant'
);

-- ---------- platform_overview: open to admins, closed to everyone else ----------
select tests.clear_authentication();
select tests.authenticate_as(current_setting('test.ops_email'));

select ok(
  (public.platform_overview() ->> 'organizations')::int >= 1,
  'an admin gets the platform counts'
);

select is(
  jsonb_typeof(public.platform_overview() -> 'recent_organizations'),
  'array',
  'the admin gets the recent-organization list'
);

select tests.clear_authentication();
select tests.authenticate_as(current_setting('test.alice_email'));

select throws_ok(
  $$ select public.platform_overview() $$,
  '42501',
  'not a platform administrator',
  'a non-admin gets 42501 with the honest message'
);

select tests.clear_authentication();
select tests.authenticate_as_anon();

select throws_ok(
  $$ select public.platform_overview() $$,
  '42501',
  null,
  'SECURITY: anon cannot call the platform overview at all'
);

select tests.clear_authentication();

-- ---------- platform_audit_logs: append your own row, read the trail ----------
select tests.authenticate_as(current_setting('test.ops_email'));

insert into public.platform_audit_logs (user_id, action, metadata)
values (
  tests.user_id(current_setting('test.ops_email')),
  'admin.view',
  '{"path": "/admin"}'::jsonb
);

select is(
  (select count(*)::int from public.platform_audit_logs),
  1,
  'a platform admin records their own access'
);

select ok(
  (select count(*)::int from public.platform_audit_logs) >= 1,
  'a platform admin reads the access trail'
);

select throws_ok(
  $$ insert into public.platform_audit_logs (user_id, action)
     values (tests.user_id(current_setting('test.alice_email')), 'admin.impersonate') $$,
  '42501',
  null,
  'SECURITY: you may only append a row about yourself'
);

select throws_ok(
  $$ update public.platform_audit_logs set action = 'edited' $$,
  '42501',
  null,
  'SECURITY: the trail has no update grant'
);

select throws_ok(
  $$ delete from public.platform_audit_logs $$,
  '42501',
  null,
  'SECURITY: the trail has no delete grant'
);

select tests.clear_authentication();
select tests.authenticate_as(current_setting('test.alice_email'));

select throws_ok(
  $$ insert into public.platform_audit_logs (user_id, action)
     values (tests.user_id(current_setting('test.alice_email')), 'admin.view') $$,
  '42501',
  null,
  'SECURITY: a non-admin cannot write to the platform trail'
);

select is_empty(
  $$ select 1 from public.platform_audit_logs $$,
  'SECURITY: a non-admin reads zero rows of the platform trail'
);

select tests.clear_authentication();
select tests.authenticate_as_anon();

select throws_ok(
  $$ select 1 from public.platform_audit_logs $$,
  '42501',
  null,
  'SECURITY: anon has no grant on the platform trail at all'
);

select tests.clear_authentication();

select * from finish();
rollback;
