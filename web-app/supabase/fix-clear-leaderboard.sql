-- Run this entire file in Supabase SQL Editor.
-- This updates the clear function only. Running this script deletes NO records.
-- Data is cleared only when the operator uses the confirmed Clear action later.
begin;

create or replace function public.clear_hitdotclown_data()
returns void
language plpgsql security invoker set search_path = ''
as $$
begin
  -- IDs are non-null primary keys: these explicitly match the records to clear.
  -- Supabase safeupdate requires a WHERE clause on each DELETE.
  delete from public.game_attempts where id is not null;
  delete from public.players where id is not null;
end;
$$;

revoke all on function public.clear_hitdotclown_data() from public, anon, authenticated;
grant execute on function public.clear_hitdotclown_data() to service_role;

notify pgrst, 'reload schema';
commit;
