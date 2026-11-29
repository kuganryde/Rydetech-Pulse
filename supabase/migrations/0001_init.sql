-- Rydetech Pulse: production schema + Realtime Authorization.
-- Principles: deny by default (RLS on everything), least privilege,
-- presenters are real accounts, participants are Supabase *anonymous* users
-- (no signup, but every request still carries a JWT we can authorise and rate-limit).

create extension if not exists pgcrypto;

-- ------------------------------------------------------------------
-- Events: owned by a presenter. Holds the editable deck and a snapshot
-- of live results for persistence/reporting.
-- ------------------------------------------------------------------
create table public.events (
  id          uuid primary key default gen_random_uuid(),
  owner_id    uuid not null references auth.users(id) on delete cascade,
  code        char(6) not null check (code ~ '^[0-9]{6}$'),
  status      text not null default 'draft' check (status in ('draft', 'live', 'ended')),
  doc         jsonb not null check (pg_column_size(doc) < 256000),
  live_state  jsonb not null default '{}'::jsonb check (pg_column_size(live_state) < 4000000),
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);

-- A code may be reused over time, but only one *live* event can hold it.
create unique index events_live_code_uq on public.events (code) where status = 'live';
create index events_owner_idx on public.events (owner_id);

alter table public.events enable row level security;
alter table public.events force row level security;

-- Presenters (non-anonymous) manage only their own events.
create policy events_owner_select on public.events for select to authenticated
  using (owner_id = (select auth.uid()));
create policy events_owner_insert on public.events for insert to authenticated
  with check (owner_id = (select auth.uid()) and coalesce((select auth.jwt() ->> 'is_anonymous')::boolean, false) = false);
create policy events_owner_update on public.events for update to authenticated
  using (owner_id = (select auth.uid())) with check (owner_id = (select auth.uid()));
create policy events_owner_delete on public.events for delete to authenticated
  using (owner_id = (select auth.uid()));

create or replace function public.touch_updated_at() returns trigger
language plpgsql set search_path = '' as $$
begin new.updated_at := now(); return new; end $$;
create trigger events_touch before update on public.events
  for each row execute function public.touch_updated_at();

-- Participants only learn whether a code is live (no enumeration of decks or owners).
create or replace function public.code_is_live(p_code text) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.events e where e.code = p_code and e.status = 'live');
$$;
revoke all on function public.code_is_live(text) from public;
grant execute on function public.code_is_live(text) to authenticated;

-- Helpers used by Realtime policies. SECURITY DEFINER so participants can be
-- authorised without being able to SELECT the events table themselves.
create or replace function public.pulse_is_owner(p_code text) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.events e
                 where e.code = p_code and e.status = 'live' and e.owner_id = (select auth.uid()));
$$;
revoke all on function public.pulse_is_owner(text) from public;
grant execute on function public.pulse_is_owner(text) to authenticated;

-- ------------------------------------------------------------------
-- Realtime Authorization (private broadcast channels)
-- Topic format: pulse:<code>:<snap|act|ack>[:<user-uuid>]
-- ------------------------------------------------------------------
alter table realtime.messages enable row level security;

-- RECEIVE snapshots: anyone signed in (incl. anonymous) for a live code.
create policy pulse_snap_receive on realtime.messages for select to authenticated
  using (
    realtime.messages.extension = 'broadcast'
    and split_part((select realtime.topic()), ':', 1) = 'pulse'
    and split_part((select realtime.topic()), ':', 3) = 'snap'
    and public.code_is_live(split_part((select realtime.topic()), ':', 2))
  );

-- SEND snapshots: only the owner. Participants cannot forge results.
create policy pulse_snap_send on realtime.messages for insert to authenticated
  with check (
    realtime.messages.extension = 'broadcast'
    and split_part((select realtime.topic()), ':', 3) = 'snap'
    and public.pulse_is_owner(split_part((select realtime.topic()), ':', 2))
  );

-- SEND actions: any signed-in user, live codes only.
create policy pulse_act_send on realtime.messages for insert to authenticated
  with check (
    realtime.messages.extension = 'broadcast'
    and split_part((select realtime.topic()), ':', 1) = 'pulse'
    and split_part((select realtime.topic()), ':', 3) = 'act'
    and public.code_is_live(split_part((select realtime.topic()), ':', 2))
  );

-- RECEIVE actions: only the owner (participants never see each other's raw answers).
create policy pulse_act_receive on realtime.messages for select to authenticated
  using (
    realtime.messages.extension = 'broadcast'
    and split_part((select realtime.topic()), ':', 3) = 'act'
    and public.pulse_is_owner(split_part((select realtime.topic()), ':', 2))
  );

-- Per-user acknowledgements: owner sends, only that user receives.
create policy pulse_ack_send on realtime.messages for insert to authenticated
  with check (
    realtime.messages.extension = 'broadcast'
    and split_part((select realtime.topic()), ':', 3) = 'ack'
    and public.pulse_is_owner(split_part((select realtime.topic()), ':', 2))
  );
create policy pulse_ack_receive on realtime.messages for select to authenticated
  using (
    realtime.messages.extension = 'broadcast'
    and split_part((select realtime.topic()), ':', 3) = 'ack'
    and (
      split_part((select realtime.topic()), ':', 4) = (select auth.uid())::text
      -- the owner must be able to join the channel in order to send on it
      or public.pulse_is_owner(split_part((select realtime.topic()), ':', 2))
    )
  );
