create table if not exists public.participants (
  id uuid primary key default gen_random_uuid(),
  student_id text not null check (student_id ~ '^[0-9]{7}$'),
  full_name text not null check (full_name ~ '^[A-Za-z .-]+$'),
  created_at timestamptz not null default now()
);

alter table public.participants enable row level security;

create unique index if not exists participants_student_id_key
on public.participants (student_id);

grant insert on table public.participants to anon;
revoke select on table public.participants from anon, authenticated, public;
grant select (student_id) on table public.participants to anon;

drop policy if exists "Public can register participants"
on public.participants;

create policy "Public can register participants"
on public.participants
for insert
to anon
with check (
  student_id ~ '^[0-9]{7}$'
  and full_name ~ '^[A-Za-z .-]+$'
);

drop policy if exists "Public can check participant student IDs"
on public.participants;

create policy "Public can check participant student IDs"
on public.participants
for select
to anon
using (true);
