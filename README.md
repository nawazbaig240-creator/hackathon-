# SwarmRelief Hyderabad Dispatch

SwarmRelief is an accessible, resilient multi-unit emergency swarm dispatch dashboard for Hyderabad, Telangana.

## Key Capabilities

- **Swarm Allocation Engine (`src/swarm.js`)**: Automatically scales multi-unit dispatch (Ambulances, Fire Engines, Police, Rescue Units, Supply Trucks) by emergency type, severity level (`Low`–`Critical`), and casualty count (`1–500`), or lets operators choose manual single-unit dispatch.
- **Concurrent Multi-Incident Dispatch**: Dispatch multiple active emergencies simultaneously without double-booking vehicles, track live per-unit progress proportional to route duration, and return completed units to base for redeployment.
- **Efficient Road Routing (`src/routing.js`)**:
  - Single-pass Mapbox Directions API routing (avoids duplicate `2N` dispatch calls).
  - Bounded LRU caching for snapped locations and road routes.
  - `AbortController` timeouts and request superseding on rapid clicks.
  - Optional local arterial fallback corridor routing when offline or rate-limited.
- **Centralized Error & Event Tracking (`src/error-tracker.js`)**:
  - Captures global `error` and `unhandledrejection` events, Mapbox/WebGL errors, network/API failures, and input validation warnings.
  - Live Diagnostics drawer with severity filters, clear control, and JSON export.
- **Security & Accessibility (`index.html`, `styles/main.css`, `src/ui.js`)**:
  - Safe DOM construction via `createElement` and `textContent` (no `innerHTML` with dynamic content).
  - Content Security Policy meta tag and zero inline event handlers.
  - Full keyboard location selection (Quick Hyderabad Zones, Latitude/Longitude inputs, Pin Map Center), skip link, `aria-live` status updates, `role="progressbar"`, `:focus-visible` outlines, and `prefers-reduced-motion` support.

## Running Locally

```bash
npm start
```

Open `http://127.0.0.1:4173` in your browser.

## Running Tests

```bash
npm test
```
