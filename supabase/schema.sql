-- Apply in the Supabase SQL editor. Invite users through Supabase Auth, then add
-- their auth.users IDs to family_members. Never expose the service_role key.
create extension if not exists pgcrypto;

create table if not exists public.family_members (
  user_id uuid primary key references auth.users(id) on delete cascade,
  display_name text not null default '',
  active boolean not null default true,
  created_at timestamptz not null default now()
);
create table if not exists public.archive_admins (
  user_id uuid primary key references public.family_members(user_id) on delete cascade
);
create table if not exists public.videos (
  id uuid primary key default gen_random_uuid(),
  object_key text not null unique check (object_key ~ '^videos/[0-9a-f-]{36}\.mp4$'),
  title text not null check (length(trim(title)) between 1 and 200),
  description text not null default '',
  recorded_on date,
  event text not null default '',
  people text[] not null default '{}',
  places text[] not null default '{}',
  thumbnail_key text,
  status text not null default 'draft' check (status in ('draft', 'published')),
  transcript jsonb not null default '[]'::jsonb check (jsonb_typeof(transcript) = 'array'),
  visual_segments jsonb not null default '[]'::jsonb check (jsonb_typeof(visual_segments) = 'array'),
  created_by uuid not null references auth.users(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
alter table public.videos add column if not exists visual_segments jsonb not null default '[]'::jsonb check (jsonb_typeof(visual_segments) = 'array');
create index if not exists videos_status_created_idx on public.videos(status, created_at desc);

create or replace function public.is_family_member() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.family_members where user_id = auth.uid() and active);
$$;
create or replace function public.is_archive_admin() returns boolean
language sql stable security definer set search_path = public as $$
  select public.is_family_member() and exists (select 1 from public.archive_admins where user_id = auth.uid());
$$;
revoke all on function public.is_family_member() from public;
revoke all on function public.is_archive_admin() from public;
grant execute on function public.is_family_member() to authenticated;
grant execute on function public.is_archive_admin() to authenticated;

alter table public.family_members enable row level security;
alter table public.archive_admins enable row level security;
alter table public.videos enable row level security;

drop policy if exists "members see own membership" on public.family_members;
create policy "members see own membership" on public.family_members for select to authenticated
  using (user_id = auth.uid() and active);
drop policy if exists "admins see own role" on public.archive_admins;
create policy "admins see own role" on public.archive_admins for select to authenticated
  using (user_id = auth.uid() and public.is_family_member());
drop policy if exists "members see published videos" on public.videos;
create policy "members see published videos" on public.videos for select to authenticated
  using (public.is_family_member() and (status = 'published' or public.is_archive_admin() or created_by = auth.uid()));
drop policy if exists "admins add videos" on public.videos;
create policy "admins add videos" on public.videos for insert to authenticated
  with check (public.is_family_member() and created_by = auth.uid() and (status = 'draft' or public.is_archive_admin()));
drop policy if exists "admins edit videos" on public.videos;
create policy "admins edit videos" on public.videos for update to authenticated
  using (public.is_archive_admin() or (public.is_family_member() and created_by = auth.uid() and status = 'draft'))
  with check (public.is_archive_admin() or (public.is_family_member() and created_by = auth.uid() and status = 'draft'));
drop policy if exists "admins delete videos" on public.videos;
create policy "admins delete videos" on public.videos for delete to authenticated
  using (public.is_archive_admin());

create or replace function public.protect_video_identity() returns trigger
language plpgsql as $$
begin
  if current_user = 'authenticated' and not public.is_archive_admin() and
    (new.object_key is distinct from old.object_key or
     new.created_by is distinct from old.created_by or
     new.status is distinct from old.status) then
    raise exception 'Only an archive admin can change video ownership or publication';
  end if;
  new.updated_at = now();
  return new;
end;
$$;
drop trigger if exists protect_video_identity on public.videos;
create trigger protect_video_identity before update on public.videos
  for each row execute function public.protect_video_identity();

grant select on public.family_members, public.archive_admins to authenticated;
grant select, insert, update, delete on public.videos to authenticated;
revoke all on public.family_members, public.archive_admins, public.videos from anon;
