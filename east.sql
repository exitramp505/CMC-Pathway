-- Run once in CMC Pathway. Only server-side clients can read or change these records.
create table public.cmc_east_expo (
  id int primary key default 1 check (id=1),
  invite text not null default replace(gen_random_uuid()::text,'-','') || left(replace(gen_random_uuid()::text,'-',''),16),
  active boolean not null default true,
  closes_at timestamptz not null default '2027-03-18 00:00 America/New_York'
);
insert into public.cmc_east_expo(id) values (1);
create table public.cmc_east_requests (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  fingerprint text not null,
  source_hash text not null,
  form jsonb not null,
  tickets int not null check (tickets between 0 and 12),
  beds int not null check (beds between 0 and 22),
  stage text not null default 'Pending' check (stage in ('Pending','Approved','Waitlisted','Cancelled')),
  review jsonb not null default '{}',
  revision int not null default 0,
  receipt boolean not null default false,
  notice boolean not null default false
);
create unique index cmc_east_unique_request on public.cmc_east_requests(fingerprint) where stage <> 'Cancelled';
alter table public.cmc_east_expo enable row level security;
alter table public.cmc_east_requests enable row level security;
revoke all on public.cmc_east_expo, public.cmc_east_requests from public, anon, authenticated;
grant select,update on public.cmc_east_expo to service_role;
grant select,insert,update on public.cmc_east_requests to service_role;

create or replace function public.cmc_guard_east_request() returns trigger
language plpgsql security invoker set search_path = '' as $$
declare t integer; b integer;
begin
  perform 1 from public.cmc_east_expo where id=1 for update;
  if TG_OP='INSERT' then
    if (select count(*) from public.cmc_east_requests where created_at > now()-interval '1 hour' and source_hash=new.source_hash)>=12
      or (select count(*) from public.cmc_east_requests where created_at > now()-interval '24 hours')>=80
      then raise exception 'east_rate'; end if;
  end if;
  if new.stage='Approved' and exists (
    select 1 from public.cmc_east_requests r
    cross join lateral jsonb_array_elements(r.form->'people') p
    cross join lateral jsonb_array_elements(new.form->'people') n
    where r.stage='Approved' and r.id<>new.id and p->>'email'=n->>'email'
  ) then raise exception 'east_overlap'; end if;
  if new.stage in ('Pending','Approved') then
    select coalesce(sum(tickets),0),coalesce(sum(beds),0) into t,b from public.cmc_east_requests
      where stage='Approved' and id<>new.id;
    if t+new.tickets>12 or b+new.beds>22 then
      if new.stage='Approved' then raise exception 'east_capacity'; end if;
      if TG_OP='INSERT' then new.stage:='Waitlisted'; end if;
    end if;
  end if;
  return new;
end $$;
revoke all on function public.cmc_guard_east_request() from public,anon,authenticated;
create trigger check_east_capacity before insert or update of stage,tickets,beds on public.cmc_east_requests
for each row execute function public.cmc_guard_east_request();
