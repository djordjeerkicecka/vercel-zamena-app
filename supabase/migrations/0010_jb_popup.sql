-- Only keyed digests, counters and deadlines. No email, phone or raw IP.
create table if not exists public.jb_popup_limits (
  bucket text primary key,
  hits integer not null,
  expires_at timestamptz not null
);
create index if not exists jb_popup_expiry on public.jb_popup_limits(expires_at);
alter table public.jb_popup_limits enable row level security;
revoke all on public.jb_popup_limits from public, anon, authenticated;
grant select, insert, update, delete on public.jb_popup_limits to service_role;

-- Atomic across concurrent Vercel instances. A limit of 1 is a one-use claim.
create or replace function public.jb_popup_take(p_bucket text, p_limit integer, p_seconds integer)
returns boolean language plpgsql security invoker set search_path = '' as $$
declare
  taken integer;
begin
  if length(p_bucket) <> 64 or p_limit not between 1 and 100 or p_seconds not between 1 and 3600 then
    raise exception 'Invalid bucket parameters';
  end if;
  delete from public.jb_popup_limits where bucket in (
    select bucket from public.jb_popup_limits where expires_at <= now()
    order by expires_at limit 50 for update skip locked
  );
  insert into public.jb_popup_limits as b (bucket, hits, expires_at)
    values (p_bucket, 1, now() + make_interval(secs => p_seconds))
  on conflict (bucket) do update set
    hits = case when b.expires_at <= now() then 1 else b.hits + 1 end,
    expires_at = case when b.expires_at <= now() then excluded.expires_at else b.expires_at end
  where b.expires_at <= now() or b.hits < p_limit
  returning hits into taken;
  return taken is not null;
end;
$$;
revoke all on function public.jb_popup_take(text,integer,integer) from public, anon, authenticated;
grant execute on function public.jb_popup_take(text,integer,integer) to service_role;
