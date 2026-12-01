create unique index if not exists participants_student_id_key
on public.participants (student_id);

revoke select on table public.participants from anon, authenticated, public;
grant select (student_id) on table public.participants to anon;

drop policy if exists "Public can check participant student IDs"
on public.participants;

create policy "Public can check participant student IDs"
on public.participants
for select
to anon
using (true);
