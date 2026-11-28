-- 011: opportunistic pruning of stale rate-limit buckets — the Phase 6/7
-- backlog item called out in ADR-0007's consequences.
--
-- Buckets are only ever read through rate_limit_hit(), which compares
-- window_start against now() - p_window_seconds. Once a bucket's window is
-- far in the past the row can never be consulted again, so the next hit for
-- any key sweeps up to 50 of the oldest dead rows: no cron, no new role,
-- no second mechanism to operate.
--
-- The sweep is deliberately best-effort and happens AFTER the budget
-- decision: fail-closed applies to the limiter itself, not to housekeeping,
-- so a pruning error must never turn a within-budget caller into a 429.

create index if not exists rate_limits_window_start_idx
  on public.rate_limits (window_start);

create or replace function public.rate_limit_hit(
  p_key text,
  p_limit integer,
  p_window_seconds integer
)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_count integer;
begin
  if p_key is null or char_length(p_key) > 512 then
    raise exception 'rate limit key must be 1-512 characters'
      using errcode = '22023';
  end if;

  if p_limit < 1 or p_window_seconds < 1 then
    raise exception 'rate limit parameters must be positive'
      using errcode = '22023';
  end if;

  insert into public.rate_limits as rl (key, window_start, count)
  values (p_key, now(), 1)
  on conflict (key) do update set
    count = case
      when rl.window_start < now() - make_interval(secs => p_window_seconds)
        then 1
      else rl.count + 1
    end,
    window_start = case
      when rl.window_start < now() - make_interval(secs => p_window_seconds)
        then now()
      else rl.window_start
    end
  returning rl.count into v_count;

  -- Housekeeping: sweep dead buckets (window over an hour old — every
  -- window we ever read is 60s, so an hour is a wide margin). Bounded to
  -- 50 rows per hit to keep the statement cheap, and isolated in its own
  -- exception block so a failure degrades to "rows stay a bit longer"
  -- rather than denying an allowed request.
  begin
    delete from public.rate_limits
    where key in (
      select key from public.rate_limits
      where window_start < now() - interval '1 hour'
      order by window_start
      limit 50
    );
  exception when others then
    raise warning 'rate_limits prune skipped: %', sqlerrm;
  end;

  return v_count <= p_limit;
end;
$$;

revoke execute on function public.rate_limit_hit(text, integer, integer)
  from public;
grant execute on function public.rate_limit_hit(text, integer, integer)
  to anon, authenticated;
