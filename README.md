# SEABLING Cultural Atlas

A Next.js application with a Supabase-powered SEABLING venue map. The visitor
map reads node positions from `public.map_nodes` and receives live coordinate
changes through Supabase Realtime. The admin editor is available at
`/admin/map-editor`.

## Supabase setup

Set `NEXT_PUBLIC_SUPABASE_URL` and `NEXT_PUBLIC_SUPABASE_ANON_KEY` in
`.env.local`. The client expects `public.map_nodes` to have these columns:

| Column | Type | Notes |
| --- | --- | --- |
| `id` | `uuid` | Primary key |
| `label` | `text` | Pin label |
| `description` | `text` | Visitor-facing location details |
| `image_url` | `text` | Optional public location photo URL |
| `images` | `text[]` | Optional visitor photo carousel URLs |
| `agenda` | `jsonb` | Optional schedule entries with `time`, `title`, optional `performer`, and optional `status` |
| `category` | `text` | Optional visitor-facing zone category |
| `location` | `text` | Optional location subtitle |
| `icon` | `text` | Pin symbol: `palm`, `food`, `venue`, `ticket`, `workshop`, `sponsor`, or `info` |
| `pin_number` | `integer` | Custom pin number from 0 to 999 |
| `x_percent` | `double precision` | Between 0 and 100 |
| `y_percent` | `double precision` | Between 0 and 100 |

Apply `supabase/migrations/20261201000600_map_node_descriptions.sql` to add
the description column before editing and saving visitor-facing descriptions.
Until it is applied, existing map pins continue to load but cannot save
descriptions.

Apply `supabase/migrations/20261201000700_map_node_images.sql` to add the
optional image URL and create the public `map-node-images` Storage bucket.
The editor accepts JPG, PNG, and WebP files up to 5 MB. Images in this bucket
are public so visitors can view them; anonymous uploads and deletes are
restricted to this bucket, consistent with the event map's public editor
permissions.

Apply `supabase/migrations/20261201000800_map_node_icons.sql` to add the
themed pin icon field. Choose an icon for each location in the map editor;
custom location names are independent of the selected icon.

Apply `supabase/migrations/20261201000900_map_node_pin_numbers.sql` to add
custom pin numbers. Each pin displays its icon and number together.

Apply `supabase/migrations/20261201001000_map_node_feed_content.sql` to add
optional photo carousel, category, location subtitle, and agenda fields. Agenda
is a JSON array, for example:

```json
[
  {
    "time": "17:00 - 18:00",
    "title": "Opening performance",
    "performer": "SEABLING Stage",
    "status": "live"
  }
]
```

The visitor card falls back to `image_url` for older nodes and hides the agenda
section when no schedule is provided.

Enable row-level security and allow the public anon role to read and edit map
coordinates for this one-off event:

```sql
alter table public.map_nodes enable row level security;

create policy "Map nodes are readable"
on public.map_nodes for select
to anon, authenticated
using (true);

create policy "Public can insert map nodes"
on public.map_nodes for insert
to anon
with check (true);

create policy "Public can update map nodes"
on public.map_nodes for update
to anon
using (true)
with check (true);
```

Apply `supabase/migrations/20261201000300_public_map_node_deletes.sql` to
allow the editor to delete pins. In the editor, new pins are created directly
in Supabase; changing a pin name, description, photo, or position is staged
until **Save changes** is clicked.

Add `map_nodes` to the `supabase_realtime` publication in Supabase so visitor
pages receive saved edits without reloading. The editor reads, creates, updates,
and deletes `map_nodes` directly through the public Supabase client. Photos
are uploaded to the public `map-node-images` Storage bucket.

### Participant registration

The visitor map asks for a seven-digit student ID and an English full name
before opening the map. Apply
`supabase/migrations/20261201000400_participant_registration.sql` to create
`public.participants` and allow anonymous inserts. Also apply
`supabase/migrations/20261201000500_unique_participant_student_ids.sql` if the
registration table was created previously. It enables checking only the
student ID column and enforces uniqueness to prevent concurrent duplicate
registrations. Registration details are also stored in the browser's local
storage to avoid asking again on that browser.

### Admin login

The editor checks the submitted username and password against
`public.admin_users` and stores a per-tab unlock flag in `sessionStorage`.
The table must contain `id`, `username`, and `password`. Apply
`supabase/migrations/20261201000200_public_admin_login.sql` to allow the
browser's anon client to perform that check.

This is intentionally a lightweight setup, not secure authentication:
`admin_users` contains plaintext passwords and the public anon role can read
the table. Anyone with the app's public key can inspect those credentials or
edit map positions. Do not use this configuration for private or production
data; revoke the anon grants and policies after the event.

The visitor and admin maps render `public/map-4k.png` on a high-DPI canvas. It
is rasterized from the vector master at `public/models/Untitled-4.svg`; keep the
SVG as the source of truth when updating the map. A compressed JPEG version is
also available at `public/models/Untitled-4.jpg`.

## Run locally

```bash
npm install
npm run dev
```

Open [http://localhost:3000](http://localhost:3000) to view the visitor map.
