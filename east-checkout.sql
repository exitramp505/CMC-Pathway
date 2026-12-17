-- Update the existing private East registration tables. All access remains server-side.
create table public.cmc_east_coverage (
  id uuid primary key default gen_random_uuid(),
  code_hash text unique not null,
  recipients text[] not null check(cardinality(recipients) between 1 and 12),
  active boolean not null default true,
  created_at timestamptz not null default now()
);
alter table public.cmc_east_coverage enable row level security;
revoke all on public.cmc_east_coverage from public, anon, authenticated;
grant select,insert,update on public.cmc_east_coverage to service_role;
alter table public.cmc_east_requests
  add column checkout text not null default 'manual' check(checkout in ('manual','held','capturing','paid','covered','expired')),
  add column hold_until timestamptz,
  add column coverage_id uuid references public.cmc_east_coverage(id),
  add column order_id text unique,
  add column capture_id text unique,
  add column total_cents integer check(total_cents>=0),
  add column payment_key text,
  add column pricing jsonb,
  add constraint cmc_east_paid_valid check(checkout<>'paid' or (order_id is not null and capture_id is not null and total_cents>0));
create or replace function public.cmc_guard_east_request() returns trigger
language plpgsql security invoker set search_path = '' as $$
declare t integer; b integer; k integer; 
begin
  perform 1 from public.cmc_east_expo where id=1 for update;
  if TG_OP='INSERT' and (
    (select count(*) from public.cmc_east_requests where created_at>now()-interval '1 hour' and source_hash=new.source_hash)>=20
    or (select count(*) from public.cmc_east_requests where created_at>now()-interval '24 hours')>=150
  ) then raise exception 'east_rate'; end if;
  if TG_OP='UPDATE' and old.checkout='held' and new.checkout='capturing' and old.hold_until<=clock_timestamp()
    then raise exception 'east_expired'; end if;
  if new.stage='Cancelled' or new.checkout='expired' then return new; end if;
  if new.coverage_id is not null and (TG_OP='INSERT' or new.checkout='capturing') then
    perform 1 from public.cmc_east_coverage where id=new.coverage_id and active for share;
    if not found then raise exception 'east_code'; end if;
  end if;
  if new.stage='Approved' or new.checkout in ('held','capturing') then
    if exists (
      select 1 from public.cmc_east_requests r
      cross join lateral jsonb_array_elements(r.form->'people') p
      cross join lateral jsonb_array_elements(new.form->'people') n
      where (r.stage='Approved' or r.checkout='capturing' or (r.checkout='held' and r.hold_until>now()))
      and r.id<>new.id and lower(p->>'email')=lower(n->>'email')
    ) then raise exception 'east_overlap'; end if;
    if new.coverage_id is not null and exists (
      select 1 from public.cmc_east_requests r where r.coverage_id=new.coverage_id and r.id<>new.id
      and (r.stage='Approved' or r.checkout='capturing' or (r.checkout='held' and r.hold_until>now()))
    ) then raise exception 'east_code'; end if;
  end if;
  select coalesce(sum(tickets),0),coalesce(sum(beds),0),coalesce(sum((r.form->>'kings')::integer),0)
    into t,b,k from public.cmc_east_requests r
    where (stage='Approved' or checkout='capturing' or (checkout='held' and hold_until>now())) and id<>new.id;
  if t+new.tickets>12 or b+new.beds>22 or k+coalesce((new.form->>'kings')::integer,0)>5 then
    if new.stage='Approved' or new.checkout in ('held','capturing') then raise exception 'east_capacity'; end if;
    if TG_OP='INSERT' then new.stage:='Waitlisted'; end if;
  end if;
  return new;
end $$;
-- Trigger already fires on stage, tickets and beds. Checkout transitions update stage too.
alter table public.cmc_east_expo add column ticket_code text not null default 'EAST-'||upper(left(replace(gen_random_uuid()::text,'-',''),8));
