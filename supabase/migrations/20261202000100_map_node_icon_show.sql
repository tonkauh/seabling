-- Add "show" to the allowed icon values for map_nodes.
-- Drop the existing constraint and recreate it with the new value.
alter table public.map_nodes
  drop constraint if exists map_nodes_icon_check;

alter table public.map_nodes
  add constraint map_nodes_icon_check
  check (icon in ('palm', 'food', 'venue', 'ticket', 'workshop', 'sponsor', 'info', 'show'));
