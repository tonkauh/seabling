# SEABLING Cultural Atlas

A Next.js application with an interactive Southeast Asia map.

The map uses the site plan at `public/models/Untitled-4.svg` and its raster
background at `public/images/venue-map-background.jpg`. Replace those assets to
update the map artwork while keeping the existing zone markers and interactions.

The map component owns the map navigation and zone interactions:

```tsx
import AseanMap from "@/components/AseanMap";
import { venueZones } from "@/data/venueZones";

<AseanMap
  zones={venueZones}
  selectedZoneId={selectedZoneId}
  onZoneSelect={setSelectedZoneId}
/>;
```

The SVG references a compressed JPEG background so mobile browsers can download
and decode the map more quickly. Drag to pan, use the mouse wheel or pinch to
zoom, or use the on-screen zoom and reset controls.

## Run locally

```bash
npm install
npm run dev
```

Open [http://localhost:3000](http://localhost:3000) to explore the map.
