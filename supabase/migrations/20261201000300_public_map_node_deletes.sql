grant delete on table public.map_nodes to anon;

drop policy if exists "Public can delete map nodes" on public.map_nodes;

create policy "Public can delete map nodes"
on public.map_nodes
for delete
to anon
using (true);
