alter table public.map_nodes
add column if not exists image_url text;

insert into storage.buckets (
  id,
  name,
  public,
  file_size_limit,
  allowed_mime_types
)
values (
  'map-node-images',
  'map-node-images',
  true,
  5242880,
  array['image/jpeg', 'image/png', 'image/webp']
)
on conflict (id) do update
set
  public = excluded.public,
  file_size_limit = excluded.file_size_limit,
  allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists "Public can read map node images" on storage.objects;
create policy "Public can read map node images"
on storage.objects
for select
to public
using (bucket_id = 'map-node-images');

drop policy if exists "Public can upload map node images" on storage.objects;
create policy "Public can upload map node images"
on storage.objects
for insert
to anon
with check (bucket_id = 'map-node-images');

drop policy if exists "Public can delete map node images" on storage.objects;
create policy "Public can delete map node images"
on storage.objects
for delete
to anon
using (bucket_id = 'map-node-images');
