alter table public.admin_users
  add column if not exists auth_email text;

revoke all on table public.admin_users from public, anon, authenticated;
grant all on table public.admin_users to service_role;
alter table public.admin_users enable row level security;
