alter table public.map_nodes
add column if not exists pin_number integer;

with numbered_nodes as (
  select id, row_number() over (order by id)::integer as pin_number
  from public.map_nodes
)
update public.map_nodes as nodes
set pin_number = numbered_nodes.pin_number
from numbered_nodes
where nodes.id = numbered_nodes.id
  and nodes.pin_number is null;

alter table public.map_nodes
alter column pin_number set default 1,
alter column pin_number set not null;

do $$
begin
  if not exists (
    select 1
    from pg_constraint
    where conname = 'map_nodes_pin_number_check'
      and conrelid = 'public.map_nodes'::regclass
  ) then
    alter table public.map_nodes
    add constraint map_nodes_pin_number_check
    check (pin_number between 0 and 999);
  end if;
end
$$;
