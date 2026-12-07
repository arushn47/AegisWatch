-- ============================================================================
-- AegisWatch — Review 3 Features Migration (100% Free Tier / Supabase Native)
-- ============================================================================
-- Adds:
--   1. Family Safety Circles & One-Tap Check-In
--      (`safety_circles`, `safety_circle_members`, Realtime + invite-code RPCs)
--   2. Two-Way SOS Beacon & Responder Triage Queue
--      (`sos_beacons`, deterministic urgency scoring, role-based RLS, Realtime)
--   3. Hazard-Driven Readiness Score & Go-Bag Tracker
--      (`readiness_profiles`, `readiness_checklists`)
--
-- Safe to run multiple times (idempotent). Run AFTER `supabase/schema.sql`.
-- ============================================================================

create extension if not exists pgcrypto;

-- ---------------------------------------------------------------------------
-- 1. Family Safety Circles & One-Tap Check-In
-- ---------------------------------------------------------------------------
create table if not exists public.safety_circles (
  id          uuid primary key default gen_random_uuid(),
  name        text not null check (char_length(trim(name)) between 1 and 60),
  invite_code text not null unique,
  created_by  uuid not null references auth.users (id) on delete cascade,
  created_at  timestamptz not null default now()
);

create index if not exists safety_circles_invite_idx on public.safety_circles (invite_code);

create table if not exists public.safety_circle_members (
  id              uuid primary key default gen_random_uuid(),
  circle_id       uuid not null references public.safety_circles (id) on delete cascade,
  user_id         uuid not null references auth.users (id) on delete cascade,
  display_name    text not null default 'Member',
  status          text not null default 'UNKNOWN'
                    check (status in ('UNKNOWN', 'SAFE', 'NEED_HELP')),
  status_note     text,
  latitude        double precision check (latitude is null or latitude between -90 and 90),
  longitude       double precision check (longitude is null or longitude between -180 and 180),
  last_checkin_at timestamptz,
  joined_at       timestamptz not null default now(),
  unique (circle_id, user_id)
);

create index if not exists safety_circle_members_circle_idx on public.safety_circle_members (circle_id);
create index if not exists safety_circle_members_user_idx   on public.safety_circle_members (user_id);

-- Security-definer helper avoids self-referential RLS recursion on members.
create or replace function public.fn_is_circle_member(p_circle_id uuid)
returns boolean
language sql
security definer
stable
set search_path = public
as $$
  select exists (
    select 1
    from public.safety_circle_members m
    where m.circle_id = p_circle_id
      and m.user_id = auth.uid()
  );
$$;

alter table public.safety_circles        enable row level security;
alter table public.safety_circle_members enable row level security;

drop policy if exists "Safety circles visible to members" on public.safety_circles;
create policy "Safety circles visible to members"
  on public.safety_circles for select
  to authenticated
  using (created_by = auth.uid() or public.fn_is_circle_member(id));

drop policy if exists "Safety circles creatable by authenticated" on public.safety_circles;
create policy "Safety circles creatable by authenticated"
  on public.safety_circles for insert
  to authenticated
  with check (created_by = auth.uid());

drop policy if exists "Safety circles deletable by creator" on public.safety_circles;
create policy "Safety circles deletable by creator"
  on public.safety_circles for delete
  to authenticated
  using (created_by = auth.uid());

drop policy if exists "Circle members visible to circle mates" on public.safety_circle_members;
create policy "Circle members visible to circle mates"
  on public.safety_circle_members for select
  to authenticated
  using (public.fn_is_circle_member(circle_id));

drop policy if exists "Circle members manage own row" on public.safety_circle_members;
create policy "Circle members manage own row"
  on public.safety_circle_members for all
  to authenticated
  using (user_id = auth.uid())
  with check (user_id = auth.uid());

-- Generate a 6-character unambiguous alphanumeric invite code.
create or replace function public.fn_generate_invite_code()
returns text
language plpgsql
as $$
declare
  v_chars constant text := 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  v_code  text := '';
  i       int;
begin
  for i in 1..6 loop
    v_code := v_code || substr(v_chars, 1 + floor(random() * length(v_chars))::int, 1);
  end loop;
  return v_code;
end;
$$;

create or replace function public.create_safety_circle(
  p_name         text,
  p_display_name text default null
)
returns public.safety_circles
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid     uuid := auth.uid();
  v_circle  public.safety_circles;
  v_code    text;
  v_attempt int := 0;
  v_name    text;
begin
  if v_uid is null then
    raise exception 'Authentication required';
  end if;

  select coalesce(
    nullif(trim(p_display_name), ''),
    up.full_name,
    split_part(up.email, '@', 1),
    'Member'
  )
  into v_name
  from public.user_profiles up
  where up.id = v_uid;

  v_name := coalesce(v_name, 'Member');

  loop
    v_attempt := v_attempt + 1;
    v_code := public.fn_generate_invite_code();
    exit when not exists (select 1 from public.safety_circles where invite_code = v_code)
           or v_attempt > 10;
  end loop;

  insert into public.safety_circles (name, invite_code, created_by)
  values (trim(p_name), v_code, v_uid)
  returning * into v_circle;

  insert into public.safety_circle_members (circle_id, user_id, display_name, status)
  values (v_circle.id, v_uid, v_name, 'SAFE')
  on conflict (circle_id, user_id) do nothing;

  return v_circle;
end;
$$;

create or replace function public.join_safety_circle(
  p_invite_code  text,
  p_display_name text default null
)
returns public.safety_circles
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid    uuid := auth.uid();
  v_circle public.safety_circles;
  v_name   text;
begin
  if v_uid is null then
    raise exception 'Authentication required';
  end if;

  select *
    into v_circle
    from public.safety_circles
   where invite_code = upper(trim(coalesce(p_invite_code, '')));

  if not found then
    raise exception 'Invalid invite code';
  end if;

  select coalesce(
    nullif(trim(p_display_name), ''),
    up.full_name,
    split_part(up.email, '@', 1),
    'Member'
  )
  into v_name
  from public.user_profiles up
  where up.id = v_uid;

  v_name := coalesce(v_name, 'Member');

  insert into public.safety_circle_members (circle_id, user_id, display_name, status)
  values (v_circle.id, v_uid, v_name, 'UNKNOWN')
  on conflict (circle_id, user_id) do update
    set display_name = excluded.display_name;

  return v_circle;
end;
$$;

create or replace function public.update_circle_checkin(
  p_status text,
  p_note   text default null,
  p_lat    double precision default null,
  p_lng    double precision default null
)
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid   uuid := auth.uid();
  v_count int := 0;
  v_stat  text := upper(coalesce(p_status, 'SAFE'));
begin
  if v_uid is null then
    raise exception 'Authentication required';
  end if;

  if v_stat not in ('UNKNOWN', 'SAFE', 'NEED_HELP') then
    raise exception 'Invalid status %', p_status;
  end if;

  update public.safety_circle_members
     set status          = v_stat,
         status_note     = p_note,
         latitude        = coalesce(p_lat, latitude),
         longitude       = coalesce(p_lng, longitude),
         last_checkin_at = now()
   where user_id = v_uid;

  get diagnostics v_count = row_count;
  return v_count;
end;
$$;

-- ---------------------------------------------------------------------------
-- 2. Two-Way SOS Beacon & Responder Triage Queue
-- ---------------------------------------------------------------------------
create table if not exists public.sos_beacons (
  id              uuid primary key default gen_random_uuid(),
  user_id         uuid not null references auth.users (id) on delete cascade,
  reporter_name   text not null default 'Citizen',
  latitude        double precision not null check (latitude between -90 and 90),
  longitude       double precision not null check (longitude between -180 and 180),
  headcount       integer not null default 1 check (headcount between 1 and 500),
  injury_status   text not null default 'NONE'
                    check (injury_status in ('NONE', 'MINOR', 'SEVERE', 'CRITICAL')),
  battery_pct     integer check (battery_pct is null or battery_pct between 0 and 100),
  notes           text,
  urgency_score   integer not null default 10,
  status          text not null default 'OPEN'
                    check (status in ('OPEN', 'CLAIMED', 'DISPATCHED', 'RESOLVED', 'CANCELLED')),
  claimed_by      uuid references auth.users (id) on delete set null,
  claimed_by_name text,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now(),
  resolved_at     timestamptz
);

create index if not exists sos_beacons_status_urgency_idx
  on public.sos_beacons (status, urgency_score desc, created_at desc);
create index if not exists sos_beacons_user_idx
  on public.sos_beacons (user_id, created_at desc);

-- Deterministic urgency score (0–100) honoring RULE 1.1.
create or replace function public.fn_compute_sos_urgency(
  p_injury    text,
  p_headcount integer,
  p_battery   integer
)
returns integer
language sql
immutable
as $$
  select least(100, greatest(0,
    (case upper(coalesce(p_injury, 'NONE'))
      when 'CRITICAL' then 60
      when 'SEVERE'   then 40
      when 'MINOR'    then 20
      else 5
    end)
    + (case
        when p_battery is null then 0
        when p_battery <= 15   then 20
        when p_battery <= 30   then 10
        when p_battery <= 50   then 5
        else 0
      end)
    + least(20, greatest(1, coalesce(p_headcount, 1)) * 3)
  ));
$$;

create or replace function public.fn_sos_beacon_before_write()
returns trigger
language plpgsql
as $$
begin
  new.injury_status := upper(coalesce(new.injury_status, 'NONE'));
  new.status        := upper(coalesce(new.status, 'OPEN'));
  new.urgency_score := public.fn_compute_sos_urgency(new.injury_status, new.headcount, new.battery_pct);
  new.updated_at    := now();
  if new.status in ('RESOLVED', 'CANCELLED') and new.resolved_at is null then
    new.resolved_at := now();
  elsif new.status in ('OPEN', 'CLAIMED', 'DISPATCHED') then
    new.resolved_at := null;
  end if;
  return new;
end;
$$;

drop trigger if exists trg_sos_beacons_before_write on public.sos_beacons;
create trigger trg_sos_beacons_before_write
  before insert or update on public.sos_beacons
  for each row execute function public.fn_sos_beacon_before_write();

create or replace function public.fn_is_responder()
returns boolean
language sql
security definer
stable
set search_path = public
as $$
  select exists (
    select 1
    from public.user_profiles up
    where up.id = auth.uid()
      and lower(coalesce(up.role, 'user')) in ('responder', 'admin')
  );
$$;

alter table public.sos_beacons enable row level security;

drop policy if exists "SOS visible to owner or responders" on public.sos_beacons;
create policy "SOS visible to owner or responders"
  on public.sos_beacons for select
  to authenticated
  using (user_id = auth.uid() or public.fn_is_responder());

drop policy if exists "Citizens can submit own SOS" on public.sos_beacons;
create policy "Citizens can submit own SOS"
  on public.sos_beacons for insert
  to authenticated
  with check (user_id = auth.uid());

drop policy if exists "Owner or responder can update SOS" on public.sos_beacons;
create policy "Owner or responder can update SOS"
  on public.sos_beacons for update
  to authenticated
  using (user_id = auth.uid() or public.fn_is_responder())
  with check (user_id = auth.uid() or public.fn_is_responder());

-- Role-switch helper for Review 3 responder triage verification.
create or replace function public.toggle_responder_mode(p_enable boolean)
returns text
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid  uuid := auth.uid();
  v_role text := case when p_enable then 'responder' else 'user' end;
begin
  if v_uid is null then
    raise exception 'Authentication required';
  end if;

  update public.user_profiles
     set role       = v_role,
         updated_at = now()
   where id = v_uid;

  return v_role;
end;
$$;

-- ---------------------------------------------------------------------------
-- 3. Hazard-Driven Readiness Score & Go-Bag Tracker
-- ---------------------------------------------------------------------------
create table if not exists public.readiness_profiles (
  user_id        uuid primary key references auth.users (id) on delete cascade,
  home_label     text,
  latitude       double precision check (latitude is null or latitude between -90 and 90),
  longitude      double precision check (longitude is null or longitude between -180 and 180),
  household_size integer not null default 1 check (household_size between 1 and 50),
  meeting_point  text,
  updated_at     timestamptz not null default now()
);

create table if not exists public.readiness_checklists (
  id         uuid primary key default gen_random_uuid(),
  user_id    uuid not null references auth.users (id) on delete cascade,
  item_key   text not null,
  category   text not null default 'EVACUATION',
  label      text not null,
  is_packed  boolean not null default false,
  updated_at timestamptz not null default now(),
  unique (user_id, item_key)
);

create index if not exists readiness_checklists_user_idx on public.readiness_checklists (user_id);

alter table public.readiness_profiles   enable row level security;
alter table public.readiness_checklists enable row level security;

drop policy if exists "Readiness profile managed by owner" on public.readiness_profiles;
create policy "Readiness profile managed by owner"
  on public.readiness_profiles for all
  to authenticated
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

drop policy if exists "Readiness checklist managed by owner" on public.readiness_checklists;
create policy "Readiness checklist managed by owner"
  on public.readiness_checklists for all
  to authenticated
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

drop trigger if exists trg_readiness_profiles_updated_at on public.readiness_profiles;
create trigger trg_readiness_profiles_updated_at
  before update on public.readiness_profiles
  for each row execute function public.fn_set_updated_at();

drop trigger if exists trg_readiness_checklists_updated_at on public.readiness_checklists;
create trigger trg_readiness_checklists_updated_at
  before update on public.readiness_checklists
  for each row execute function public.fn_set_updated_at();

-- ---------------------------------------------------------------------------
-- 4. Grants & Realtime
-- ---------------------------------------------------------------------------
grant select, insert, delete on public.safety_circles        to authenticated;
grant select, insert, update, delete on public.safety_circle_members to authenticated;
grant select, insert, update on public.sos_beacons           to authenticated;
grant select, insert, update, delete on public.readiness_profiles    to authenticated;
grant select, insert, update, delete on public.readiness_checklists  to authenticated;

grant execute on function public.fn_is_circle_member(uuid)                to authenticated;
grant execute on function public.fn_is_responder()                        to authenticated;
grant execute on function public.create_safety_circle(text, text)         to authenticated;
grant execute on function public.join_safety_circle(text, text)           to authenticated;
grant execute on function public.update_circle_checkin(text, text, double precision, double precision) to authenticated;
grant execute on function public.toggle_responder_mode(boolean)           to authenticated;

do $$
declare
  v_all_tables boolean;
  v_tbl        text;
begin
  select puballtables into v_all_tables
  from pg_publication
  where pubname = 'supabase_realtime';

  if not found or v_all_tables then
    return;
  end if;

  foreach v_tbl in array array['safety_circle_members', 'sos_beacons'] loop
    if not exists (
      select 1
      from pg_publication_tables
      where pubname = 'supabase_realtime'
        and schemaname = 'public'
        and tablename = v_tbl
    ) then
      execute format('alter publication supabase_realtime add table public.%I', v_tbl);
    end if;
  end loop;
end $$;

alter table public.safety_circle_members replica identity full;
alter table public.sos_beacons           replica identity full;
