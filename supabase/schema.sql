-- Run once in a new Supabase project's SQL editor. No personal data or secrets here.
begin;
create schema if not exists extensions;
create extension if not exists pgcrypto with schema extensions;

create table public.households (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users(id),
  state jsonb not null,
  revision bigint not null default 0,
  updated_at timestamptz not null default now(),
  constraint small_state check (octet_length(state::text) < 2000000)
);
create table public.household_members (
  user_id uuid primary key references auth.users(id) on delete cascade,
  household_id uuid not null references public.households(id) on delete cascade,
  joined_at timestamptz not null default now()
);
create index household_members_household_idx on public.household_members(household_id);
create table public.household_invites (
  code_hash text primary key,
  household_id uuid not null references public.households(id) on delete cascade,
  created_by uuid not null references auth.users(id),
  expires_at timestamptz not null default now() + interval '7 days',
  used_at timestamptz
);
alter table public.households enable row level security;
alter table public.household_members enable row level security;
alter table public.household_invites enable row level security;

create function public.is_household_member(hid uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists(select 1 from public.household_members where household_id = hid and user_id = auth.uid());
$$;
revoke all on function public.is_household_member(uuid) from public;
grant execute on function public.is_household_member(uuid) to authenticated;
create policy "Members read their household" on public.households for select to authenticated using (public.is_household_member(id));
create policy "Members read their membership" on public.household_members for select to authenticated using (public.is_household_member(household_id));
-- No direct write policies. All mutations go through checked, atomic RPCs.
revoke all on public.households, public.household_members, public.household_invites from anon, authenticated;
grant select on public.households, public.household_members to authenticated;

create function public.get_my_household() returns uuid
language sql stable security definer set search_path = '' as $$
  select household_id from public.household_members where user_id = auth.uid();
$$;

create function public.create_household(initial_state jsonb) returns uuid
language plpgsql security definer set search_path = '' as $$
declare hid uuid; who uuid := auth.uid();
begin
  if who is null then raise exception 'Authentication required'; end if;
  if exists(select 1 from public.household_members where user_id=who) then raise exception 'Already a family member'; end if;
  if initial_state->>'version' is distinct from '1' or jsonb_typeof(initial_state->'profiles') is distinct from 'array' then raise exception 'Invalid state'; end if;
  insert into public.households(owner_id,state) values(who,initial_state) returning id into hid;
  insert into public.household_members(user_id,household_id) values(who,hid);
  return hid;
end;$$;

create function public.save_household(household_id uuid, new_state jsonb, expected_revision bigint) returns bigint
language plpgsql security definer set search_path = '' as $$
declare next_revision bigint;
begin
  if not public.is_household_member(household_id) then raise exception 'Access denied'; end if;
  if new_state->>'version' is distinct from '1' or jsonb_typeof(new_state->'profiles') is distinct from 'array'
    or jsonb_typeof(new_state->'inventory') is distinct from 'array' or jsonb_typeof(new_state->'settings') is distinct from 'object'
    or jsonb_array_length(new_state->'profiles') not between 1 and 6 then raise exception 'Invalid state'; end if;
  update public.households set state=new_state, revision=revision+1, updated_at=now()
    where id=household_id and revision=expected_revision returning revision into next_revision;
  if next_revision is null then raise exception 'Conflict: family state changed on another device'; end if;
  return next_revision;
end;$$;

create function public.make_invite() returns text
language plpgsql security definer set search_path = '' as $$
declare hid uuid; code text;
begin
  hid := public.get_my_household();
  if hid is null then raise exception 'Family not found'; end if;
  if (select count(*) from public.household_members where household_id=hid)>=6 then raise exception 'Family has six members'; end if;
  if (select count(*) from public.household_invites where created_by=auth.uid() and expires_at>now() and used_at is null)>=10 then raise exception 'Too many invitations'; end if;
  code := upper(encode(extensions.gen_random_bytes(12),'hex'));
  insert into public.household_invites(code_hash,household_id,created_by)
    values(encode(extensions.digest(code,'sha256'),'hex'),hid,auth.uid());
  return code;
end;$$;

create function public.join_household(invite_code text) returns uuid
language plpgsql security definer set search_path = '' as $$
declare invitation public.household_invites; who uuid := auth.uid();
begin
  if who is null then raise exception 'Authentication required'; end if;
  if length(invite_code)<>24 then raise exception 'Invalid invitation'; end if;
  if public.get_my_household() is not null then raise exception 'Already a family member'; end if;
  select * into invitation from public.household_invites
    where code_hash=encode(extensions.digest(upper(trim(invite_code)),'sha256'),'hex') and used_at is null and expires_at>now() for update;
  if not found then raise exception 'Invalid or expired invitation'; end if;
  perform 1 from public.households where id=invitation.household_id for update;
  if (select count(*) from public.household_members where household_id=invitation.household_id)>=6 then raise exception 'Family has six members'; end if;
  insert into public.household_members(user_id,household_id) values(who,invitation.household_id);
  update public.household_invites set used_at=now() where code_hash=invitation.code_hash;
  return invitation.household_id;
end;$$;

revoke all on function public.get_my_household() from public;
revoke all on function public.create_household(jsonb) from public;
revoke all on function public.save_household(uuid,jsonb,bigint) from public;
revoke all on function public.make_invite() from public;
revoke all on function public.join_household(text) from public;
grant execute on function public.get_my_household(),public.create_household(jsonb),public.save_household(uuid,jsonb,bigint),public.make_invite(),public.join_household(text) to authenticated;
commit;
