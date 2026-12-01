grant select on table public.admin_users to anon;

create policy "Public can read admin login records"
on public.admin_users
for select
to anon
using (true);
