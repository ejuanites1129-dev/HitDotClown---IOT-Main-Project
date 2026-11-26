-- Run once AFTER schema.sql. Safe to rerun; existing games are preserved.
-- Only the public leaderboard function is anonymous-readable.
begin;

create index if not exists game_attempts_player_best_idx
  on public.game_attempts (player_id, score desc, ended_at asc, id asc);

create or replace function public.hitdotclown_public_leaderboard(
  p_limit integer default 20, p_offset integer default 0, p_search text default ''
)
returns table(rank bigint, username text, score bigint, played_at timestamptz, total_players bigint)
language sql stable security definer set search_path = ''
as $$
  with best as (
    select distinct on (a.player_id) a.player_id, a.score, a.ended_at, a.id
    from public.game_attempts a
    order by a.player_id, a.score desc, a.ended_at asc, a.id asc
  ), ranked as (
    select row_number() over (order by b.score desc, b.ended_at asc, b.id asc) as rank,
      p.username, b.score, b.ended_at as played_at
    from best b join public.players p on p.id = b.player_id
  )
  select r.rank, r.username, r.score, r.played_at, count(*) over ()
  from ranked r
  where strpos(lower(r.username), lower(left(btrim(coalesce(p_search, '')), 24))) > 0
  order by r.rank
  offset greatest(coalesce(p_offset, 0), 0)
  limit least(greatest(coalesce(p_limit, 20), 1), 100);
$$;
revoke all on function public.hitdotclown_public_leaderboard(integer, integer, text) from public;
grant usage on schema public to anon, authenticated, service_role;
grant execute on function public.hitdotclown_public_leaderboard(integer, integer, text) to anon, authenticated, service_role;

create table if not exists public.leaderboard_email_jobs (
  id uuid primary key,
  player_id uuid not null references public.players(id) on delete cascade,
  game_started_at timestamptz not null,
  status text not null default 'pending' check (status in ('pending','sending','sent','failed')),
  attempts integer not null default 0 check (attempts between 0 and 5),
  next_attempt_at timestamptz not null default now(),
  lease_token uuid,
  lease_until timestamptz,
  last_error text,
  created_at timestamptz not null default now(),
  sent_at timestamptz
);
create index if not exists leaderboard_email_jobs_pending_idx
  on public.leaderboard_email_jobs (status, next_attempt_at);
alter table public.leaderboard_email_jobs enable row level security;
revoke all on public.leaderboard_email_jobs from public, anon, authenticated;
grant select, insert, update, delete on public.leaderboard_email_jobs to service_role;

create or replace function public.enqueue_hitdotclown_email(
  p_id uuid, p_username text, p_email text, p_started_at timestamptz
)
returns public.leaderboard_email_jobs
language plpgsql security invoker set search_path = ''
as $$
declare v_player public.players; v_job public.leaderboard_email_jobs;
begin
  v_player := public.identify_hitdotclown_player(p_username, p_email);
  insert into public.leaderboard_email_jobs (id, player_id, game_started_at)
  values (p_id, v_player.id, p_started_at) on conflict (id) do nothing;
  select * into strict v_job from public.leaderboard_email_jobs where id = p_id;
  if v_job.player_id <> v_player.id or v_job.game_started_at <> p_started_at then
    raise exception 'Email request ID belongs to another game' using errcode = '23505';
  end if;
  return v_job;
end;
$$;

-- A lease prevents two event computers/workers from claiming the same message.
create or replace function public.claim_hitdotclown_emails(p_limit integer default 5)
returns table(id uuid, lease_token uuid, username text, email text, attempts integer)
language sql volatile security invoker set search_path = ''
as $$
  with candidates as (
    select j.id from public.leaderboard_email_jobs j
    where j.attempts < 5 and (
      (j.status in ('pending','failed') and j.next_attempt_at <= now())
      or (j.status = 'sending' and j.lease_until < now())
    )
    order by j.created_at
    limit least(greatest(coalesce(p_limit, 5), 1), 10)
    for update skip locked
  ), claimed as (
    update public.leaderboard_email_jobs j
    set status = 'sending', attempts = j.attempts + 1,
      lease_token = gen_random_uuid(), lease_until = now() + interval '5 minutes'
    where j.id in (select c.id from candidates c)
    returning j.*
  )
  select j.id, j.lease_token, p.username, p.email, j.attempts
  from claimed j join public.players p on p.id = j.player_id;
$$;

create or replace function public.finish_hitdotclown_email(
  p_id uuid, p_lease_token uuid, p_sent boolean, p_error text default null
)
returns boolean
language plpgsql security invoker set search_path = ''
as $$
begin
  update public.leaderboard_email_jobs j
  set status = case when p_sent then 'sent' else 'failed' end,
    sent_at = case when p_sent then now() else null end,
    next_attempt_at = now() + make_interval(secs => least(3600, 60 * power(2, greatest(j.attempts - 1, 0)))::integer),
    last_error = case when p_sent then null else left(coalesce(p_error, 'SMTP delivery failed'), 200) end,
    lease_until = null, lease_token = null
  where j.id = p_id and j.status = 'sending' and j.lease_token = p_lease_token;
  return found;
end;
$$;

revoke all on function public.enqueue_hitdotclown_email(uuid, text, text, timestamptz) from public, anon, authenticated;
revoke all on function public.claim_hitdotclown_emails(integer) from public, anon, authenticated;
revoke all on function public.finish_hitdotclown_email(uuid, uuid, boolean, text) from public, anon, authenticated;
grant execute on function public.enqueue_hitdotclown_email(uuid, text, text, timestamptz) to service_role;
grant execute on function public.claim_hitdotclown_emails(integer) to service_role;
grant execute on function public.finish_hitdotclown_email(uuid, uuid, boolean, text) to service_role;

notify pgrst, 'reload schema';
commit;
