-- HitDotClown: paste this ENTIRE script into the Supabase SQL Editor and Run.
-- Safe to rerun. No existing players/attempts are deleted.
begin;

create table if not exists public.players (
  id uuid primary key default gen_random_uuid(),
  username text not null check (char_length(btrim(username)) between 1 and 24),
  email text not null unique,
  created_at timestamptz not null default now(),
  constraint players_email_normalized check (
    email = lower(btrim(email))
    and char_length(email) <= 254
    and email ~ '^[^[:space:]@]+@[^[:space:]@]+[.][^[:space:]@]+$'
  )
);

create table if not exists public.game_attempts (
  -- The app generates this ID when play starts. Retries reuse it.
  id uuid primary key,
  player_id uuid not null references public.players(id) on delete cascade,
  score bigint not null check (score >= 0 and score <= 9007199254740991),
  started_at timestamptz not null,
  ended_at timestamptz not null,
  created_at timestamptz not null default now(),
  constraint attempts_time_order check (ended_at >= started_at)
);

create index if not exists attempts_player_history_idx
  on public.game_attempts (player_id, ended_at desc, id desc);
create index if not exists attempts_leaderboard_idx
  on public.game_attempts (score desc, ended_at asc, id asc);
create index if not exists players_username_idx on public.players (lower(username));

-- This local app accesses Supabase exclusively through its server-side secret.
-- Publishable/anonymous browser clients cannot read or write player contacts.
alter table public.players enable row level security;
alter table public.game_attempts enable row level security;
revoke all on public.players, public.game_attempts from anon, authenticated;
grant select, insert, update, delete on public.players, public.game_attempts to service_role;

create or replace function public.identify_hitdotclown_player(p_username text, p_email text)
returns public.players
language plpgsql security invoker set search_path = ''
as $$
declare v_player public.players;
begin
  insert into public.players (username, email)
  values (btrim(p_username), lower(btrim(p_email)))
  on conflict (email) do update set username = excluded.username
  returning * into v_player;
  return v_player;
end;
$$;

-- One transaction: deduplicate the player by normalized email, then insert ONE
-- immutable completed attempt. Concurrent retries of the same UUID are safe.
create or replace function public.record_hitdotclown_attempt(
  p_id uuid, p_username text, p_email text, p_score bigint,
  p_started_at timestamptz, p_ended_at timestamptz
)
returns public.game_attempts
language plpgsql security invoker set search_path = ''
as $$
declare v_player public.players; v_attempt public.game_attempts;
begin
  v_player := public.identify_hitdotclown_player(p_username, p_email);
  insert into public.game_attempts (id, player_id, score, started_at, ended_at)
  values (p_id, v_player.id, p_score, p_started_at, p_ended_at)
  on conflict (id) do nothing;
  select * into strict v_attempt from public.game_attempts where id = p_id;
  if v_attempt.player_id <> v_player.id or v_attempt.score <> p_score
     or v_attempt.started_at <> p_started_at or v_attempt.ended_at <> p_ended_at then
    raise exception 'Attempt ID already belongs to a different game' using errcode = '23505';
  end if;
  return v_attempt;
end;
$$;

create or replace function public.search_hitdotclown_players(
  p_query text, p_offset integer default 0, p_limit integer default 50
)
returns setof public.players
language sql stable security invoker set search_path = ''
as $$
  select p.* from public.players p
  where char_length(btrim(p_query)) > 0 and (
    strpos(lower(p.username), lower(btrim(p_query))) > 0
    or strpos(p.email, lower(btrim(p_query))) > 0
  )
  order by lower(p.username), p.id
  offset greatest(p_offset, 0) limit least(greatest(p_limit, 1), 100);
$$;

-- Only called after the operator types CLEAR in local settings.
create or replace function public.clear_hitdotclown_data()
returns void
language plpgsql security invoker set search_path = ''
as $$
begin
  -- Explicit primary-key filters are required by Supabase's safeupdate guard.
  -- Both statements stay in the same transaction; a failure rolls back both.
  delete from public.game_attempts where id is not null;
  delete from public.players where id is not null;
end;
$$;

revoke all on function public.identify_hitdotclown_player(text, text) from public, anon, authenticated;
revoke all on function public.record_hitdotclown_attempt(uuid, text, text, bigint, timestamptz, timestamptz) from public, anon, authenticated;
revoke all on function public.search_hitdotclown_players(text, integer, integer) from public, anon, authenticated;
revoke all on function public.clear_hitdotclown_data() from public, anon, authenticated;
grant execute on function public.identify_hitdotclown_player(text, text) to service_role;
grant execute on function public.record_hitdotclown_attempt(uuid, text, text, bigint, timestamptz, timestamptz) to service_role;
grant execute on function public.search_hitdotclown_players(text, integer, integer) to service_role;
grant execute on function public.clear_hitdotclown_data() to service_role;

notify pgrst, 'reload schema';
commit;
