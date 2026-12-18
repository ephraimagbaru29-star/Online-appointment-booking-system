-- ============================================================================
-- Migration 0004: add provider_id to services so each staff member owns
-- their own services and cannot access others'.
-- Run in Supabase SQL Editor after 0003_organisations.sql
-- ============================================================================

-- Add provider_id column (nullable initially so existing rows don't break).
alter table public.services
  add column if not exists provider_id uuid references public.profiles(id) on delete cascade;

-- Update RLS: staff can only manage their own services; customers see all active.
drop policy if exists services_select on public.services;
create policy services_select on public.services
  for select using (active is true or (public.is_staff() and provider_id = auth.uid()));

drop policy if exists services_staff_write on public.services;
create policy services_staff_write on public.services
  for all using (provider_id = auth.uid()) with check (provider_id = auth.uid());
