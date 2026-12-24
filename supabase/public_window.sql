-- Install these functions before opening the temporary public window.
-- No row is inserted here, so the archive remains private until activated.
create table if not exists public.public_access_window (
  singleton boolean primary key default true check (singleton),
  ends_at timestamptz not null
);
alter table public.public_access_window enable row level security;
revoke all on public.public_access_window from anon, authenticated;

create or replace function public.public_archive_status() returns jsonb
language sql stable security definer set search_path = pg_catalog, public as $$
  select jsonb_build_object(
    'active', coalesce((select ends_at > now() from public.public_access_window where singleton), false),
    'ends_at', (select ends_at from public.public_access_window where singleton)
  );
$$;
revoke all on function public.public_archive_status() from public;
grant execute on function public.public_archive_status() to anon, authenticated;

create or replace function public.public_videos()
returns table (
  id uuid, title text, description text, recorded_on date, event text,
  people text[], places text[], thumbnail_key text, status text,
  transcript jsonb, visual_segments jsonb, created_at timestamptz
)
language sql stable security definer set search_path = pg_catalog, public as $$
  select v.id, v.title, v.description, v.recorded_on, v.event,
    v.people, v.places, v.thumbnail_key, v.status,
    v.transcript, v.visual_segments, v.created_at
  from public.videos v
  where v.status = 'published'
    and exists (select 1 from public.public_access_window w where w.singleton and w.ends_at > now())
  order by v.created_at desc;
$$;
revoke all on function public.public_videos() from public;
grant execute on function public.public_videos() to anon, authenticated;

create or replace function public.public_playback_video(p_video_id uuid)
returns table (id uuid, object_key text)
language sql stable security definer set search_path = pg_catalog, public as $$
  select v.id, v.object_key from public.videos v
  where v.id = p_video_id and v.status = 'published'
    and exists (select 1 from public.public_access_window w where w.singleton and w.ends_at > now());
$$;
revoke all on function public.public_playback_video(uuid) from public;
grant execute on function public.public_playback_video(uuid) to anon, authenticated;

-- Open for 48 hours only after the frontend and Worker have been deployed:
-- insert into public.public_access_window (singleton, ends_at)
-- values (true, now() + interval '48 hours')
-- on conflict (singleton) do update set ends_at = excluded.ends_at;
-- Close early: delete from public.public_access_window where singleton;
