alter table public.map_nodes
add column if not exists description text not null default '';
