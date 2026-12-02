alter table public.map_nodes
  add column if not exists images text[],
  add column if not exists agenda jsonb,
  add column if not exists category text,
  add column if not exists location text;
