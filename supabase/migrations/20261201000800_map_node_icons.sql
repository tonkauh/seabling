alter table public.map_nodes
add column if not exists icon text not null default 'palm';

do $$
begin
  if not exists (
    select 1
    from pg_constraint
    where conname = 'map_nodes_icon_check'
      and conrelid = 'public.map_nodes'::regclass
  ) then
    alter table public.map_nodes
    add constraint map_nodes_icon_check
    check (icon in ('palm', 'food', 'venue', 'ticket', 'workshop', 'sponsor', 'info'));
  end if;
end
$$;
