# SEABLING Cultural Atlas

A Next.js application with an interactive Southeast Asia map.

The map uses the vector site plan at `public/models/Untitled-4.svg`. Replace
that asset to update the map artwork while keeping the existing zone markers
and interactions.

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

Drag to pan, use the mouse wheel or pinch to zoom, or use the on-screen zoom and
reset controls.

## Run locally

```bash
npm install
npm run dev
```

Open [http://localhost:3000](http://localhost:3000) to explore the map.
