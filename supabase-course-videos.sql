-- Course videos for the six Surplus modules.
-- Run this once in the Supabase SQL editor for project lntfxpavoqmmoobjbtcp
-- AFTER supabase-membership.sql and supabase-member-tools.sql.
-- Running it again is safe.
--
-- This file does not run by itself. Nothing here is applied until you run it.
-- It also creates the private Storage bucket named course-videos.
-- If the bucket statement fails, create that bucket in Storage yourself:
-- private, not public, 50 MB file size limit, and the mime types listed below.
-- Then run this file again.
--
-- The Surplus organization is on the Free plan. Free Storage allows a 50 MB
-- file and about 1 GB stored. A longer lesson should be a YouTube or Vimeo
-- link until the plan limit is raised. After a Pro upgrade, raise the global
-- Storage file size limit, then:
--   update storage.buckets
--   set file_size_limit = 2147483648
--   where id = 'course-videos';
-- and set COURSE_VIDEO_MAX_BYTES=2147483648 on the server.
--
-- If you later re-run supabase-member-tools.sql, run this file again so
-- member erasure still deletes lesson completion.

create table if not exists public.course_videos (
  id uuid primary key default gen_random_uuid(),
  module_key text not null,
  title text not null,
  description text not null default '',
  sort_order integer not null default 0,
  published boolean not null default false,
  is_homepage boolean not null default false,
  source_type text not null,
  storage_path text,
  thumbnail_path text,
  poster_url text,
  duration_seconds integer,
  file_name text,
  file_size_bytes bigint,
  mime_type text,
  external_url text,
  external_id text,
  created_by uuid references public.members (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint course_videos_module_key_check
    check (module_key in ('1', '2', '3', '4', '5', '6')),
  constraint course_videos_title_check
    check (char_length(title) between 1 and 120),
  constraint course_videos_description_check
    check (char_length(description) <= 2000),
  constraint course_videos_sort_order_check
    check (sort_order >= 0),
  constraint course_videos_source_type_check
    check (source_type in ('upload', 'youtube', 'vimeo')),
  constraint course_videos_duration_check
    check (duration_seconds is null or (duration_seconds >= 0 and duration_seconds <= 86400)),
  constraint course_videos_file_size_check
    check (file_size_bytes is null or file_size_bytes > 0),
  constraint course_videos_source_shape_check
    check (
      (
        source_type = 'upload'
        and storage_path is not null
        and external_url is null
        and external_id is null
      )
      or (
        source_type in ('youtube', 'vimeo')
        and storage_path is null
        and external_url is not null
        and external_id is not null
      )
    )
);

create index if not exists course_videos_module_order_idx
  on public.course_videos (module_key, sort_order, id);

create index if not exists course_videos_created_by_idx
  on public.course_videos (created_by);

create unique index if not exists course_videos_one_homepage_idx
  on public.course_videos (is_homepage)
  where is_homepage;

comment on table public.course_videos is
  'Lessons an admin adds to a course module. Uploaded files stay in a private bucket. YouTube and Vimeo lessons store only the link.';
comment on column public.course_videos.is_homepage is
  'One row can be the public homepage video. Members still only see rows marked published.';
comment on column public.course_videos.storage_path is
  'Object path inside the private course-videos bucket. Never a public URL.';

create table if not exists public.course_video_uploads (
  id uuid primary key default gen_random_uuid(),
  module_key text not null,
  video_id uuid references public.course_videos (id) on delete cascade,
  kind text not null,
  object_path text not null,
  content_type text not null,
  file_name text not null,
  file_size_bytes bigint not null,
  created_by uuid references public.members (id) on delete set null,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null,
  consumed_at timestamptz,
  constraint course_video_uploads_module_key_check
    check (module_key in ('1', '2', '3', '4', '5', '6')),
  constraint course_video_uploads_kind_check
    check (kind in ('video', 'thumbnail')),
  constraint course_video_uploads_object_path_key unique (object_path),
  constraint course_video_uploads_file_size_check
    check (file_size_bytes > 0),
  constraint course_video_uploads_file_name_check
    check (char_length(file_name) between 1 and 180)
);

create index if not exists course_video_uploads_video_idx
  on public.course_video_uploads (video_id);

create index if not exists course_video_uploads_created_by_idx
  on public.course_video_uploads (created_by);

comment on table public.course_video_uploads is
  'A short-lived permission to upload one object. The browser uploads straight to Storage. The file does not pass through the website server.';

create table if not exists public.course_video_completions (
  member_id uuid not null references public.members (id) on delete cascade,
  video_id uuid not null references public.course_videos (id) on delete cascade,
  completed_at timestamptz not null default now(),
  primary key (member_id, video_id)
);

create index if not exists course_video_completions_video_idx
  on public.course_video_completions (video_id);

comment on table public.course_video_completions is
  'Which published lesson a member marked complete. This is member data and is deleted with the member profile.';

alter table public.course_videos enable row level security;
alter table public.course_video_uploads enable row level security;
alter table public.course_video_completions enable row level security;
alter table public.course_videos force row level security;
alter table public.course_video_uploads force row level security;
alter table public.course_video_completions force row level security;

revoke all on table public.course_videos from public;
revoke all on table public.course_videos from anon;
revoke all on table public.course_videos from authenticated;
revoke all on table public.course_video_uploads from public;
revoke all on table public.course_video_uploads from anon;
revoke all on table public.course_video_uploads from authenticated;
revoke all on table public.course_video_completions from public;
revoke all on table public.course_video_completions from anon;
revoke all on table public.course_video_completions from authenticated;

grant select, insert, update, delete on table public.course_videos to service_role;
grant select, insert, update, delete on table public.course_video_uploads to service_role;
grant select, insert, update, delete on table public.course_video_completions to service_role;

-- No policies. The server uses the service role. Signed Storage URLs are
-- minted by that server for one object at a time. anon and authenticated
-- cannot read these tables or the private bucket.

-- The member row stays locked so a renewal cannot land between the check and the delete.
create or replace function public.erase_ended_member_profile(
  p_member_id uuid,
  p_now timestamptz
)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  locked public.members%rowtype;
  removed_count integer;
begin
  select *
  into locked
  from public.members
  where id = p_member_id
  for update;

  if not found then
    return false;
  end if;

  if locked.subscription_status is distinct from 'canceled' then
    return false;
  end if;

  if locked.current_period_end is not null and locked.current_period_end > p_now then
    return false;
  end if;

  delete from public.member_auth_tokens where member_id = p_member_id;
  delete from public.member_sessions where member_id = p_member_id;
  delete from public.discord_role_revocations where member_id = p_member_id;
  delete from public.discord_sync_leases where member_id = p_member_id;
  delete from public.referral_events
  where referrer_member_id = p_member_id
     or referred_member_id = p_member_id;
  delete from public.analytics_events where member_id = p_member_id;
  delete from public.member_money_snapshots where member_id = p_member_id;
  delete from public.member_checkins where member_id = p_member_id;
  delete from public.member_plan_settings where member_id = p_member_id;
  delete from public.course_video_completions where member_id = p_member_id;

  delete from public.members
  where id = p_member_id
    and subscription_status = 'canceled'
    and (current_period_end is null or current_period_end <= p_now);

  get diagnostics removed_count = row_count;
  return removed_count = 1;
end;
$$;

revoke all on function public.erase_ended_member_profile(uuid, timestamptz) from public;
revoke all on function public.erase_ended_member_profile(uuid, timestamptz) from anon;
revoke all on function public.erase_ended_member_profile(uuid, timestamptz) from authenticated;
grant execute on function public.erase_ended_member_profile(uuid, timestamptz) to service_role;

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'course-videos',
  'course-videos',
  false,
  52428800,
  array['video/mp4', 'video/webm', 'video/quicktime', 'image/jpeg', 'image/png', 'image/webp']::text[]
)
on conflict (id) do update
set
  name = excluded.name,
  public = false,
  file_size_limit = excluded.file_size_limit,
  allowed_mime_types = excluded.allowed_mime_types;
