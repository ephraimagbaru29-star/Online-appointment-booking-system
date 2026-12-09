-- ============================================================================
-- Migration 0002: reschedule_pending status + proposed time columns
-- Run this in the Supabase SQL Editor after 0001_initial_schema.sql
-- ============================================================================

-- Add proposed_start / proposed_end columns (NULL when no reschedule pending).
alter table public.appointments
  add column if not exists proposed_start timestamptz default null,
  add column if not exists proposed_end   timestamptz default null;

-- Extend the status check constraint to include 'reschedule_pending'.
alter table public.appointments
  drop constraint if exists appointments_status_check;

alter table public.appointments
  add constraint appointments_status_check
  check (status in ('pending','confirmed','completed','cancelled','reschedule_pending'));

-- ============================================================================
-- Updated reschedule_appointment RPC — sets status to 'reschedule_pending'
-- and stores the proposed new times without moving start_time/end_time yet.
-- The customer accepts (which moves start/end) or declines (cancels).
-- ============================================================================
create or replace function public.reschedule_appointment(
  p_appointment_id uuid,
  p_new_start      timestamptz,
  p_weekday        text default null,
  p_start_hhmm     text default null,
  p_end_hhmm       text default null
) returns public.appointments
language plpgsql security definer set search_path = public as $$
declare
  v_appointment public.appointments;
  v_end          timestamptz;
  v_duration_min integer;
  v_active       integer;
  v_avail        record;
  v_break        jsonb;
begin
  select * into v_appointment from public.appointments where id = p_appointment_id;
  if not found then
    raise exception 'not_found' using errcode = '20000';
  end if;
  if v_appointment.status = 'cancelled' then
    raise exception 'cannot_reschedule_cancelled' using errcode = '20000';
  end if;

  v_duration_min := extract(epoch from (v_appointment.end_time - v_appointment.start_time)) / 60;
  v_end := p_new_start + (v_duration_min || ' minutes')::interval;

  if p_new_start < now() then
    raise exception 'in_the_past' using errcode = '20000';
  end if;

  -- Lock the provider to serialise concurrent reschedules/bookings.
  perform 1 from public.profiles where id = v_appointment.provider_id for update;

  if p_weekday is not null and p_start_hhmm is not null and p_end_hhmm is not null then
    select * into v_avail from public.availability
      where provider_id = v_appointment.provider_id and weekday = p_weekday
      limit 1;
    if not found then
      raise exception 'outside_working_hours' using errcode = '20000';
    end if;
    if p_start_hhmm < v_avail.start_time or p_end_hhmm > v_avail.end_time then
      raise exception 'outside_working_hours' using errcode = '20000';
    end if;
    if coalesce(v_avail.breaks, '[]'::jsonb) <> '[]'::jsonb then
      for v_break in select * from jsonb_array_elements(v_avail.breaks) loop
        if (v_break->>'start') is not null and (v_break->>'end') is not null then
          if p_start_hhmm < (v_break->>'end') and (v_break->>'start') < p_end_hhmm then
            raise exception 'outside_working_hours' using errcode = '20000';
          end if;
        end if;
      end loop;
    end if;
  end if;

  -- Overlap check excluding this appointment.
  select count(*) into v_active from public.appointments
    where provider_id = v_appointment.provider_id
      and id <> p_appointment_id
      and status not in ('cancelled', 'reschedule_pending')
      and tstzrange(start_time, end_time, '[]') && tstzrange(p_new_start, v_end, '[]');

  if v_active > 0 then
    raise exception 'slot_taken' using errcode = '20001';
  end if;

  -- Store proposed times; do NOT move start_time/end_time yet.
  -- The customer must accept before the slot officially moves.
  update public.appointments
    set status         = 'reschedule_pending',
        proposed_start = p_new_start,
        proposed_end   = v_end,
        updated_at     = now()
    where id = p_appointment_id
    returning * into v_appointment;

  return v_appointment;
end; $$;

-- ============================================================================
-- New RPC: customer accepts a proposed reschedule.
-- Moves start_time/end_time to proposed values, re-checks overlap, clears
-- proposed columns, sets status back to 'pending' for staff re-confirmation.
-- ============================================================================
create or replace function public.accept_reschedule(
  p_appointment_id uuid,
  p_customer_id    uuid
) returns public.appointments
language plpgsql security definer set search_path = public as $$
declare
  v_appointment public.appointments;
  v_active       integer;
begin
  select * into v_appointment from public.appointments where id = p_appointment_id;
  if not found then
    raise exception 'not_found' using errcode = '20000';
  end if;
  if v_appointment.customer_id <> p_customer_id then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  if v_appointment.status <> 'reschedule_pending' then
    raise exception 'not_pending_reschedule' using errcode = '20000';
  end if;
  if v_appointment.proposed_start is null then
    raise exception 'no_proposed_time' using errcode = '20000';
  end if;
  if v_appointment.proposed_start < now() then
    raise exception 'in_the_past' using errcode = '20000';
  end if;

  -- Lock provider and re-check overlap before committing the new time.
  perform 1 from public.profiles where id = v_appointment.provider_id for update;

  select count(*) into v_active from public.appointments
    where provider_id = v_appointment.provider_id
      and id <> p_appointment_id
      and status not in ('cancelled', 'reschedule_pending')
      and tstzrange(start_time, end_time, '[]') &&
          tstzrange(v_appointment.proposed_start, v_appointment.proposed_end, '[]');

  if v_active > 0 then
    raise exception 'slot_taken' using errcode = '20001';
  end if;

  update public.appointments
    set start_time     = proposed_start,
        end_time       = proposed_end,
        proposed_start = null,
        proposed_end   = null,
        status         = 'pending',
        updated_at     = now()
    where id = p_appointment_id
    returning * into v_appointment;

  return v_appointment;
end; $$;

-- ============================================================================
-- New RPC: customer declines a proposed reschedule → cancels the appointment.
-- ============================================================================
create or replace function public.decline_reschedule(
  p_appointment_id uuid,
  p_customer_id    uuid
) returns public.appointments
language plpgsql security definer set search_path = public as $$
declare
  v_appointment public.appointments;
begin
  select * into v_appointment from public.appointments where id = p_appointment_id;
  if not found then
    raise exception 'not_found' using errcode = '20000';
  end if;
  if v_appointment.customer_id <> p_customer_id then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  if v_appointment.status <> 'reschedule_pending' then
    raise exception 'not_pending_reschedule' using errcode = '20000';
  end if;

  update public.appointments
    set status         = 'cancelled',
        proposed_start = null,
        proposed_end   = null,
        updated_at     = now()
    where id = p_appointment_id
    returning * into v_appointment;

  return v_appointment;
end; $$;

grant execute on function public.accept_reschedule(uuid, uuid)  to authenticated;
grant execute on function public.decline_reschedule(uuid, uuid) to authenticated;
grant execute on function public.reschedule_appointment(uuid, timestamptz, text, text, text) to authenticated;
