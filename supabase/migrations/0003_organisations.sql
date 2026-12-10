-- ============================================================================
-- Migration 0003: organisations + org_members
-- Run in Supabase SQL Editor after 0002_reschedule_pending.sql
-- ============================================================================

-- organisations: created by a staff user (the "owner").
create table if not exists public.organisations (
  id          uuid primary key default gen_random_uuid(),
  owner_id    uuid not null references public.profiles(id) on delete cascade,
  name        text not null check (length(name) between 2 and 120),
  description text,
  address     text,
  phone       text,
  logo_url    text,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);

-- org_members: maps staff profiles into an organisation with a designation.
-- A staff member can belong to multiple organisations.
create table if not exists public.org_members (
  id           uuid primary key default gen_random_uuid(),
  org_id       uuid not null references public.organisations(id) on delete cascade,
  user_id      uuid not null references public.profiles(id) on delete cascade,
  designation  text not null check (length(designation) between 1 and 120),
  created_at   timestamptz not null default now(),
  unique (org_id, user_id)
);

-- Add org_id (nullable) to profiles so a user can be linked to their org quickly.
alter table public.profiles
  add column if not exists org_id uuid references public.organisations(id) on delete set null;

-- updated_at triggers
drop trigger if exists organisations_touch on public.organisations;
create trigger organisations_touch before update on public.organisations
  for each row execute function public.touch_updated_at();

-- ── Row Level Security ────────────────────────────────────────────────────
alter table public.organisations enable row level security;
alter table public.org_members   enable row level security;

-- Anyone authenticated can read organisations (for the booking UI).
drop policy if exists orgs_select on public.organisations;
create policy orgs_select on public.organisations
  for select using (auth.uid() is not null);

-- Only the owner can insert / update their org.
drop policy if exists orgs_owner_insert on public.organisations;
create policy orgs_owner_insert on public.organisations
  for insert with check (owner_id = auth.uid());

drop policy if exists orgs_owner_update on public.organisations;
create policy orgs_owner_update on public.organisations
  for update using (owner_id = auth.uid());

drop policy if exists orgs_owner_delete on public.organisations;
create policy orgs_owner_delete on public.organisations
  for delete using (owner_id = auth.uid());

-- org_members: authenticated users can read; only the org owner manages members.
drop policy if exists org_members_select on public.org_members;
create policy org_members_select on public.org_members
  for select using (auth.uid() is not null);

drop policy if exists org_members_owner_write on public.org_members;
create policy org_members_owner_write on public.org_members
  for all using (
    exists (
      select 1 from public.organisations o
      where o.id = org_id and o.owner_id = auth.uid()
    )
  );
