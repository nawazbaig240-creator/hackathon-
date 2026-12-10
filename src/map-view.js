(function (root, factory) {
  const deps =
    typeof module === "object" && module.exports
      ? { config: require("./config"), geo: require("./geo") }
      : { config: root.SwarmRelief, geo: root.SwarmRelief };
  const api = factory(deps.config, deps.geo);
  if (typeof module === "object" && module.exports) {
    module.exports = api;
  }
  root.SwarmRelief = Object.assign(root.SwarmRelief || {}, api);
})(typeof globalThis !== "undefined" ? globalThis : this, function (config, geo) {
  "use strict";

  const ICON_LOGICAL_W = 64;
  const ICON_LOGICAL_H = 96;

  function getVehicleSvg(type) {
    const commonDefs =
      '<defs>' +
      '<filter id="vshadow" x="-20%" y="-20%" width="140%" height="140%">' +
      '<feDropShadow dx="0" dy="1.5" stdDeviation="1.8" flood-color="#020617" flood-opacity="0.55"/>' +
      "</filter>" +
      "</defs>";

    if (type === "Ambulance") {
      return (
        `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 96" width="64" height="96">` +
        commonDefs +
        `<g filter="url(#vshadow)">` +
        // Side mirrors & wheels hint
        `<rect x="6" y="23" width="4" height="6" rx="1.5" fill="#1e293b"/>` +
        `<rect x="54" y="23" width="4" height="6" rx="1.5" fill="#1e293b"/>` +
        // White ambulance body
        `<rect x="11" y="9" width="42" height="78" rx="9" fill="#f8fafc" stroke="#334155" stroke-width="2"/>` +
        // Red emergency hood & side stripes
        `<path d="M13 18 C13 12 17 10 22 10 L42 10 C47 10 51 12 51 18 L51 24 L13 24 Z" fill="#ef4444"/>` +
        `<rect x="11.5" y="34" width="4" height="48" fill="#ef4444"/>` +
        `<rect x="48.5" y="34" width="4" height="48" fill="#ef4444"/>` +
        // Headlights
        `<rect x="15" y="9.5" width="7" height="3" rx="1.2" fill="#fef08a"/>` +
        `<rect x="42" y="9.5" width="7" height="3" rx="1.2" fill="#fef08a"/>` +
        // Windshield
        `<path d="M15 21 L49 21 L46 31 L18 31 Z" fill="#0f172a" stroke="#475569" stroke-width="1"/>` +
        `<path d="M19 23 L32 23 L29 29 L19 29 Z" fill="#38bdf8" opacity="0.25"/>` +
        // Roof lightbar (red / white / blue)
        `<rect x="17" y="33" width="30" height="5" rx="2" fill="#1e293b"/>` +
        `<rect x="18" y="33.8" width="9" height="3.4" rx="1" fill="#ef4444"/>` +
        `<rect x="28" y="33.8" width="8" height="3.4" rx="1" fill="#f8fafc"/>` +
        `<rect x="37" y="33.8" width="9" height="3.4" rx="1" fill="#3b82f6"/>` +
        // Roof panel & visible medical cross
        `<rect x="17" y="42" width="30" height="36" rx="3" fill="#ffffff" stroke="#cbd5e1" stroke-width="1"/>` +
        `<rect x="29" y="49" width="6" height="22" rx="1" fill="#dc2626"/>` +
        `<rect x="21" y="57" width="22" height="6" rx="1" fill="#dc2626"/>` +
        // Rear taillights & bumper
        `<rect x="15" y="84" width="8" height="2.8" rx="1" fill="#dc2626"/>` +
        `<rect x="41" y="84" width="8" height="2.8" rx="1" fill="#dc2626"/>` +
        `<line x1="32" y1="81" x2="32" y2="87" stroke="#64748b" stroke-width="1.2"/>` +
        `</g></svg>`
      );
    }

    if (type === "Police") {
      return (
        `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 96" width="64" height="96">` +
        commonDefs +
        `<g filter="url(#vshadow)">` +
        // Side mirrors
        `<rect x="7" y="26" width="4" height="6" rx="1.5" fill="#0f172a"/>` +
        `<rect x="53" y="26" width="4" height="6" rx="1.5" fill="#0f172a"/>` +
        // Push bumper
        `<rect x="20" y="7" width="24" height="4" rx="1.5" fill="#334155"/>` +
        // Police SUV body (blue & white)
        `<rect x="12" y="10" width="40" height="76" rx="10" fill="#1e3a8a" stroke="#0f172a" stroke-width="2"/>` +
        // White center roof & doors
        `<rect x="13.5" y="31" width="37" height="38" rx="4" fill="#f8fafc"/>` +
        // Blue hood stripe
        `<rect x="28" y="11" width="8" height="12" fill="#3b82f6" opacity="0.45"/>` +
        // Headlights
        `<rect x="15" y="10.5" width="7" height="3" rx="1.2" fill="#e0f2fe"/>` +
        `<rect x="42" y="10.5" width="7" height="3" rx="1.2" fill="#e0f2fe"/>` +
        // Windshield & rear glass
        `<path d="M16 23 L48 23 L45 33 L19 33 Z" fill="#0f172a" stroke="#475569" stroke-width="1"/>` +
        `<path d="M18 68 L46 68 L44 77 L20 77 Z" fill="#0f172a" stroke="#475569" stroke-width="1"/>` +
        // Blue emergency lightbar
        `<rect x="16" y="38" width="32" height="5.5" rx="2" fill="#0f172a"/>` +
        `<rect x="17.5" y="39" width="11" height="3.5" rx="1" fill="#2563eb"/>` +
        `<rect x="29.5" y="39" width="5" height="3.5" rx="1" fill="#f8fafc"/>` +
        `<rect x="35.5" y="39" width="11" height="3.5" rx="1" fill="#38bdf8"/>` +
        // Police shield/text marking on roof
        `<text x="32" y="57" text-anchor="middle" font-family="Inter,sans-serif" font-size="7.5" font-weight="800" fill="#1e3a8a" letter-spacing="0.4">POLICE</text>` +
        // Rear taillights
        `<rect x="16" y="83" width="8" height="2.8" rx="1" fill="#ef4444"/>` +
        `<rect x="40" y="83" width="8" height="2.8" rx="1" fill="#ef4444"/>` +
        `</g></svg>`
      );
    }

    if (type === "Fire Engine") {
      return (
        `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 96" width="64" height="96">` +
        commonDefs +
        `<g filter="url(#vshadow)">` +
        // Side mirrors
        `<rect x="5" y="15" width="4" height="7" rx="1.5" fill="#1e293b"/>` +
        `<rect x="55" y="15" width="4" height="7" rx="1.5" fill="#1e293b"/>` +
        // Chrome front bumper
        `<rect x="11" y="5" width="42" height="5" rx="2" fill="#cbd5e1" stroke="#334155" stroke-width="1"/>` +
        // Fire truck body
        `<rect x="10" y="9" width="44" height="81" rx="6" fill="#dc2626" stroke="#450a0a" stroke-width="2"/>` +
        // Headlights
        `<rect x="13" y="9.5" width="7" height="3" rx="1" fill="#fef08a"/>` +
        `<rect x="44" y="9.5" width="7" height="3" rx="1" fill="#fef08a"/>` +
        // Cab windshield
        `<rect x="13" y="13" width="38" height="9" rx="2.5" fill="#0f172a" stroke="#7f1d1d" stroke-width="1"/>` +
        // Cab emergency lightbar
        `<rect x="15" y="24" width="34" height="4.5" rx="2" fill="#1e293b"/>` +
        `<rect x="16.5" y="24.8" width="12" height="2.9" rx="1" fill="#ef4444"/>` +
        `<rect x="29.5" y="24.8" width="5" height="2.9" rx="1" fill="#ffffff"/>` +
        `<rect x="35.5" y="24.8" width="12" height="2.9" rx="1" fill="#ef4444"/>` +
        // Pump & equipment deck
        `<rect x="13" y="33" width="14" height="50" rx="2" fill="#94a3b8" stroke="#475569" stroke-width="1"/>` +
        `<rect x="15" y="36" width="10" height="10" rx="1.5" fill="#cbd5e1"/>` +
        `<circle cx="20" cy="54" r="3.5" fill="#e2e8f0" stroke="#334155" stroke-width="1"/>` +
        `<rect x="15" y="63" width="10" height="16" rx="1.5" fill="#fca5a5" opacity="0.85"/>` +
        // Extendable silver ladder on right/center
        `<rect x="31" y="31" width="18" height="55" rx="1.5" fill="#7f1d1d" opacity="0.35"/>` +
        `<rect x="32" y="29" width="2.5" height="58" fill="#e2e8f0"/>` +
        `<rect x="45.5" y="29" width="2.5" height="58" fill="#e2e8f0"/>` +
        `<path d="M34.5 34 H45.5 M34.5 41 H45.5 M34.5 48 H45.5 M34.5 55 H45.5 M34.5 62 H45.5 M34.5 69 H45.5 M34.5 76 H45.5 M34.5 83 H45.5" stroke="#f8fafc" stroke-width="2"/>` +
        // Rear hazard bar
        `<rect x="13" y="86.5" width="38" height="3" rx="1" fill="#fbbf24"/>` +
        `</g></svg>`
      );
    }

    if (type === "Rescue Unit") {
      return (
        `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 96" width="64" height="96">` +
        commonDefs +
        `<g filter="url(#vshadow)">` +
        // Side mirrors
        `<rect x="6" y="24" width="4" height="6" rx="1.5" fill="#1e293b"/>` +
        `<rect x="54" y="24" width="4" height="6" rx="1.5" fill="#1e293b"/>` +
        // White response van body
        `<rect x="11" y="9" width="42" height="78" rx="9" fill="#f8fafc" stroke="#334155" stroke-width="2"/>` +
        // Orange emergency hood & side stripes
        `<path d="M13 18 C13 12 17 10 22 10 L42 10 C47 10 51 12 51 18 L51 23 L13 23 Z" fill="#f97316"/>` +
        `<rect x="11.5" y="35" width="4.5" height="46" fill="#f97316"/>` +
        `<rect x="48" y="35" width="4.5" height="46" fill="#f97316"/>` +
        // Headlights
        `<rect x="15" y="9.5" width="7" height="3" rx="1.2" fill="#fef08a"/>` +
        `<rect x="42" y="9.5" width="7" height="3" rx="1.2" fill="#fef08a"/>` +
        // Windshield
        `<path d="M15 21 L49 21 L46 31 L18 31 Z" fill="#0f172a" stroke="#475569" stroke-width="1"/>` +
        // Amber/Orange roof lightbar
        `<rect x="17" y="33" width="30" height="5" rx="2" fill="#1e293b"/>` +
        `<rect x="18" y="33.8" width="11" height="3.4" rx="1" fill="#f97316"/>` +
        `<rect x="30" y="33.8" width="4" height="3.4" rx="1" fill="#fef3c7"/>` +
        `<rect x="35" y="33.8" width="11" height="3.4" rx="1" fill="#f59e0b"/>` +
        // Roof equipment rack & orange chevron
        `<rect x="18" y="43" width="28" height="32" rx="3" fill="#f1f5f9" stroke="#cbd5e1" stroke-width="1"/>` +
        `<path d="M23 55 L32 47 L41 55" fill="none" stroke="#f97316" stroke-width="3.5" stroke-linecap="round" stroke-linejoin="round"/>` +
        `<path d="M23 65 L32 57 L41 65" fill="none" stroke="#ea580c" stroke-width="3.5" stroke-linecap="round" stroke-linejoin="round"/>` +
        // Rear taillights
        `<rect x="15" y="84" width="8" height="2.8" rx="1" fill="#ef4444"/>` +
        `<rect x="41" y="84" width="8" height="2.8" rx="1" fill="#ef4444"/>` +
        `</g></svg>`
      );
    }

    // Supply Truck
    return (
      `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 96" width="64" height="96">` +
      commonDefs +
      `<g filter="url(#vshadow)">` +
      `<rect x="6" y="16" width="4" height="6" rx="1.5" fill="#1e293b"/>` +
      `<rect x="54" y="16" width="4" height="6" rx="1.5" fill="#1e293b"/>` +
      // Cab
      `<rect x="13" y="8" width="38" height="22" rx="6" fill="#10b981" stroke="#064e3b" stroke-width="2"/>` +
      `<rect x="16" y="8.5" width="7" height="2.8" rx="1" fill="#fef08a"/>` +
      `<rect x="41" y="8.5" width="7" height="2.8" rx="1" fill="#fef08a"/>` +
      `<rect x="16" y="13" width="32" height="8" rx="2" fill="#0f172a"/>` +
      // Cargo box
      `<rect x="10" y="29" width="44" height="59" rx="4" fill="#f8fafc" stroke="#334155" stroke-width="2"/>` +
      `<rect x="11.5" y="34" width="4" height="48" fill="#10b981"/>` +
      `<rect x="48.5" y="34" width="4" height="48" fill="#10b981"/>` +
      `<rect x="20" y="42" width="24" height="32" rx="2" fill="#ecfdf5" stroke="#6ee7b7" stroke-width="1"/>` +
      `<text x="32" y="61" text-anchor="middle" font-family="Inter,sans-serif" font-size="8" font-weight="800" fill="#047857">SUP</text>` +
      `<rect x="14" y="85" width="8" height="2.5" rx="1" fill="#ef4444"/>` +
      `<rect x="42" y="85" width="8" height="2.5" rx="1" fill="#ef4444"/>` +
      `</g></svg>`
    );
  }

  function createVehicleImage(type, doc) {
    const documentRef = doc || (typeof document !== "undefined" ? document : null);
    if (!documentRef || typeof Image === "undefined") return Promise.resolve(null);

    const svg = getVehicleSvg(type);
    const dataUrl = "data:image/svg+xml;charset=utf-8," + encodeURIComponent(svg);

    return new Promise((resolve) => {
      const img = new Image();
      img.onload = () => {
        const canvas = documentRef.createElement("canvas");
        canvas.width = ICON_LOGICAL_W * 2;
        canvas.height = ICON_LOGICAL_H * 2;
        const ctx = canvas.getContext("2d");
        if (!ctx) {
          resolve(null);
          return;
        }
        ctx.clearRect(0, 0, canvas.width, canvas.height);
        ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
        resolve(ctx.getImageData(0, 0, canvas.width, canvas.height));
      };
      img.onerror = () => resolve(null);
      img.src = dataUrl;
    });
  }

  function createMapView(options) {
    const opts = options || {};
    const tracker = opts.tracker || null;
    let map = null;
    let mapReady = false;
    let vehicleFeatures = [];
    let vehicleCollection = { type: "FeatureCollection", features: [] };
    let activePopup = null;
    let selectedVehicleId = null;
    let is3DEnabled = true;
    const layerState = {
      incidents: true,
      ambulances: true,
      police: true,
      fire: true,
      rescue: true,
      supply: true,
      hospitals: true,
      routes: true,
      coverage: false,
      labels: true
    };

    function buildHospitalGeoJson() {
      const hospitals = config.HYDERABAD_HOSPITALS || [];
      return {
        type: "FeatureCollection",
        features: hospitals.map((h) => ({
          type: "Feature",
          properties: { id: h.id, name: h.name, type: h.type },
          geometry: { type: "Point", coordinates: [h.lng, h.lat] }
        }))
      };
    }

    function buildCoverageGeoJson(vehicles) {
      const seen = new Set();
      const features = [];
      for (let i = 0; i < vehicles.length; i++) {
        const v = vehicles[i];
        const key = `${v.home[0].toFixed(3)},${v.home[1].toFixed(3)}`;
        if (seen.has(key)) continue;
        seen.add(key);
        const ring = [];
        const rLng = 0.025;
        const rLat = 0.023;
        for (let a = 0; a <= 24; a++) {
          const theta = (a / 24) * Math.PI * 2;
          ring.push([v.home[0] + Math.cos(theta) * rLng, v.home[1] + Math.sin(theta) * rLat]);
        }
        features.push({
          type: "Feature",
          properties: { base: v.base, type: v.type },
          geometry: { type: "Polygon", coordinates: [ring] }
        });
      }
      return { type: "FeatureCollection", features };
    }

    function applyVehicleLayerFilter() {
      if (!mapReady || !map) return;
      const allowedTypes = [];
      if (layerState.ambulances) allowedTypes.push("Ambulance");
      if (layerState.police) allowedTypes.push("Police");
      if (layerState.fire) allowedTypes.push("Fire Engine");
      if (layerState.rescue) allowedTypes.push("Rescue Unit");
      if (layerState.supply) allowedTypes.push("Supply Truck");

      const filterExpr =
        allowedTypes.length === 0
          ? ["==", ["get", "type"], "__none__"]
          : ["in", ["get", "type"], ["literal", allowedTypes]];

      if (map.getLayer("vehicle-symbols")) {
        map.setFilter("vehicle-symbols", filterExpr);
      }
      if (map.getLayer("vehicle-emergency-lights")) {
        map.setFilter("vehicle-emergency-lights", [
          "all",
          ["==", ["get", "responding"], true],
          filterExpr
        ]);
      }
    }

    function buildPopupNode(v) {
      const wrap = document.createElement("div");
      wrap.className = "vehicle-popup";

      const title = document.createElement("strong");
      title.textContent = `${v.id} · ${v.type}`;
      wrap.appendChild(title);

      const etaText =
        v.status === "Available"
          ? "Standby"
          : v.etaSeconds > 0
            ? v.etaSeconds >= 60
              ? `${Math.ceil(v.etaSeconds / 60)} min`
              : `${v.etaSeconds} sec`
            : "Arrived";
      const remKm = v.distanceMeters
        ? `${((v.distanceMeters * (1 - (v.progress || 0) / 100)) / 1000).toFixed(2)} km`
        : "0.00 km";
      const destText = v.destination
        ? `${v.incidentId || ""} (${v.destination[1].toFixed(4)}, ${v.destination[0].toFixed(4)})`
        : v.base || "Base";

      const rows = [
        `Status: ${v.status} (${v.trackingMode === "gps" ? "Live GPS" : "Simulated"})`,
        `Destination: ${destText}`,
        `Speed: ${v.speedKmh || 0} km/h`,
        `Remaining: ${remKm} · ETA: ${etaText}`
      ];
      for (let i = 0; i < rows.length; i++) {
        const line = document.createElement("div");
        line.textContent = rows[i];
        wrap.appendChild(line);
      }
      return wrap;
    }

    function init(initialVehicles) {
      vehicleFeatures = initialVehicles.map((v) => ({
        type: "Feature",
        properties: {
          id: v.id,
          type: v.type,
          bearing: v.bearing,
          responding: v.status === "Responding",
          lightColour: v.type === "Police" ? "#3b82f6" : v.type === "Rescue Unit" ? "#f97316" : "#ef4444"
        },
        geometry: { type: "Point", coordinates: [v.lng, v.lat] }
      }));
      vehicleCollection = { type: "FeatureCollection", features: vehicleFeatures };

      if (typeof mapboxgl === "undefined") {
        tracker?.error("mapbox", "Mapbox GL JS library failed to load; running in controls-only mode.");
        opts.onOfflineFallback?.();
        return;
      }

      try {
        mapboxgl.accessToken = config.getMapboxToken();
        map = new mapboxgl.Map({
          container: opts.containerId || "map",
          style: "mapbox://styles/mapbox/dark-v11",
          center: config.CENTER,
          zoom: 12.4,
          minZoom: config.HYDERABAD_MAP_CONSTRAINTS.minZoom,
          maxZoom: config.HYDERABAD_MAP_CONSTRAINTS.maxZoom,
          maxBounds: config.HYDERABAD_MAP_CONSTRAINTS.maxBounds,
          renderWorldCopies: config.HYDERABAD_MAP_CONSTRAINTS.renderWorldCopies,
          pitch: 45,
          bearing: -12,
          antialias: true
        });

        map.addControl(new mapboxgl.NavigationControl(), "bottom-right");
        map.addControl(new mapboxgl.FullscreenControl(), "bottom-right");

        map.on("load", async () => {
          mapReady = true;
          const styleLayers = map.getStyle().layers || [];
          const labelLayer = styleLayers.find(
            (layer) => layer.type === "symbol" && layer.layout?.["text-field"]
          );

          if (styleLayers.some((layer) => layer["source-layer"] === "building")) {
            map.addLayer(
              {
                id: "swarmrelief-3d-buildings",
                source: "composite",
                "source-layer": "building",
                filter: ["==", "extrude", "true"],
                type: "fill-extrusion",
                minzoom: 13,
                paint: {
                  "fill-extrusion-color": "#1b2942",
                  "fill-extrusion-height": [
                    "interpolate",
                    ["linear"],
                    ["zoom"],
                    13,
                    0,
                    14.5,
                    ["coalesce", ["get", "height"], 14]
                  ],
                  "fill-extrusion-base": [
                    "interpolate",
                    ["linear"],
                    ["zoom"],
                    13,
                    0,
                    14.5,
                    ["coalesce", ["get", "min_height"], 0]
                  ],
                  "fill-extrusion-opacity": 0.78
                }
              },
              labelLayer?.id
            );
          }

          map.addSource("coverage-zones", {
            type: "geojson",
            data: buildCoverageGeoJson(initialVehicles)
          });

          map.addLayer({
            id: "coverage-zones-fill",
            type: "fill",
            source: "coverage-zones",
            layout: { visibility: layerState.coverage ? "visible" : "none" },
            paint: { "fill-color": "#22d3ee", "fill-opacity": 0.08 }
          });

          map.addLayer({
            id: "coverage-zones-line",
            type: "line",
            source: "coverage-zones",
            layout: { visibility: layerState.coverage ? "visible" : "none" },
            paint: { "line-color": "#22d3ee", "line-width": 1, "line-opacity": 0.35, "line-dasharray": [2, 2] }
          });

          map.addSource("hospitals", {
            type: "geojson",
            data: buildHospitalGeoJson()
          });

          map.addLayer({
            id: "hospital-markers",
            type: "circle",
            source: "hospitals",
            paint: {
              "circle-radius": 7,
              "circle-color": "#f43f5e",
              "circle-stroke-width": 2,
              "circle-stroke-color": "#f8fafc"
            }
          });

          map.addLayer({
            id: "hospital-labels",
            type: "symbol",
            source: "hospitals",
            minzoom: 12,
            layout: {
              "text-field": ["get", "name"],
              "text-size": 11,
              "text-offset": [0, 1.3],
              "text-anchor": "top"
            },
            paint: {
              "text-color": "#fda4af",
              "text-halo-color": "#080d17",
              "text-halo-width": 1.5
            }
          });

          await Promise.all(
            Object.keys(config.VEHICLE_TYPES).map(async (type) => {
              const imgData = await createVehicleImage(type);
              if (imgData && !map.hasImage(`vehicle-${type}`)) {
                map.addImage(`vehicle-${type}`, imgData, { pixelRatio: 2 });
              }
            })
          );

          map.addSource("routes", {
            type: "geojson",
            data: { type: "FeatureCollection", features: [] }
          });

          map.addLayer({
            id: "route-casing",
            type: "line",
            source: "routes",
            layout: { "line-cap": "round", "line-join": "round" },
            paint: { "line-color": "#0f172a", "line-width": 10, "line-opacity": 0.9 }
          });

          map.addLayer({
            id: "route-line",
            type: "line",
            source: "routes",
            layout: { "line-cap": "round", "line-join": "round" },
            paint: { "line-color": ["get", "colour"], "line-width": 5, "line-opacity": 0.95 }
          });

          map.addSource("route-endpoints", {
            type: "geojson",
            data: { type: "FeatureCollection", features: [] }
          });

          map.addLayer({
            id: "route-endpoints-layer",
            type: "circle",
            source: "route-endpoints",
            paint: {
              "circle-radius": 5,
              "circle-color": ["get", "colour"],
              "circle-stroke-width": 2,
              "circle-stroke-color": "#0f172a"
            }
          });

          map.addSource("vehicles", {
            type: "geojson",
            data: vehicleCollection
          });

          map.addLayer({
            id: "vehicle-emergency-lights",
            type: "circle",
            source: "vehicles",
            filter: ["==", ["get", "responding"], true],
            paint: {
              "circle-radius": 18,
              "circle-color": ["get", "lightColour"],
              "circle-opacity": 0.45,
              "circle-blur": 0.65
            }
          });

          map.addLayer({
            id: "vehicle-symbols",
            type: "symbol",
            source: "vehicles",
            layout: {
              "icon-image": ["concat", "vehicle-", ["get", "type"]],
              "icon-size": [
                "interpolate",
                ["linear"],
                ["zoom"],
                10.8,
                0.38,
                13,
                0.44,
                16,
                0.5
              ],
              "icon-allow-overlap": true,
              "icon-ignore-placement": true,
              "icon-pitch-alignment": "map",
              "icon-rotation-alignment": "map",
              "icon-rotate": ["get", "bearing"]
            }
          });

          map.on("mouseenter", "vehicle-symbols", () => {
            map.getCanvas().style.cursor = "pointer";
          });

          map.on("mouseleave", "vehicle-symbols", () => {
            map.getCanvas().style.cursor = "";
          });

          map.on("click", "vehicle-symbols", (event) => {
            const feature = event.features?.[0];
            const vehicleId = feature?.properties?.id;
            const vehicle = opts.getVehicleById?.(vehicleId);
            if (!vehicle) return;
            selectedVehicleId = vehicleId;
            if (activePopup) activePopup.remove();
            activePopup = new mapboxgl.Popup({ closeButton: true, offset: 18 })
              .setLngLat([vehicle.lng, vehicle.lat])
              .setDOMContent(buildPopupNode(vehicle))
              .addTo(map);
            activePopup.on("close", () => {
              if (selectedVehicleId === vehicleId) {
                selectedVehicleId = null;
                activePopup = null;
              }
            });
          });

          map.on("click", "hospital-markers", (event) => {
            const feature = event.features?.[0];
            if (!feature) return;
            const props = feature.properties || {};
            const coords = feature.geometry?.coordinates;
            if (!coords) return;
            const box = document.createElement("div");
            box.className = "vehicle-popup";
            const title = document.createElement("strong");
            title.textContent = props.name || "Hyderabad Hospital";
            const info = document.createElement("div");
            info.textContent = `Category: ${props.type || "Emergency Hospital"}`;
            const note = document.createElement("div");
            note.textContent = "Verified Hyderabad Emergency Facility";
            box.appendChild(title);
            box.appendChild(info);
            box.appendChild(note);
            if (activePopup) activePopup.remove();
            activePopup = new mapboxgl.Popup({ closeButton: true, offset: 14 })
              .setLngLat(coords)
              .setDOMContent(box)
              .addTo(map);
          });

          map.on("mouseenter", "hospital-markers", () => {
            map.getCanvas().style.cursor = "pointer";
          });

          map.on("mouseleave", "hospital-markers", () => {
            map.getCanvas().style.cursor = "";
          });

          opts.onLoad?.();
        });

        map.on("click", (event) => {
          const hit = map.queryRenderedFeatures(event.point, { layers: ["vehicle-symbols", "hospital-markers"] });
          if (hit && hit.length > 0) return;
          opts.onMapClick?.([event.lngLat.lng, event.lngLat.lat]);
        });

        map.on("error", (event) => {
          tracker?.error("mapbox", event?.error?.message || "Mapbox map error");
        });

        map.getCanvas()?.addEventListener("webglcontextlost", () => {
          tracker?.error("webgl", "WebGL map context lost.");
        });
      } catch (err) {
        tracker?.error("mapbox", err, "Map initialization failed");
        opts.onOfflineFallback?.();
      }
    }

    function updateVehicles(vehicles) {
      if (!mapReady || !map) return;
      for (let i = 0; i < vehicles.length; i++) {
        const v = vehicles[i];
        const f = vehicleFeatures[i];
        f.properties.bearing = v.bearing;
        f.properties.responding = v.status === "Responding";
        f.geometry.coordinates[0] = v.lng;
        f.geometry.coordinates[1] = v.lat;
        if (selectedVehicleId === v.id && activePopup) {
          activePopup.setLngLat([v.lng, v.lat]).setDOMContent(buildPopupNode(v));
        }
      }
      map.getSource("vehicles")?.setData(vehicleCollection);
    }

    let lastFlashToggle = 0;
    let flashPhase = false;
    function pulseEmergencyLights(now) {
      if (!mapReady || !map || !map.getLayer("vehicle-emergency-lights")) return;
      if (now - lastFlashToggle < 160) return;
      lastFlashToggle = now;
      flashPhase = !flashPhase;
      map.setPaintProperty("vehicle-emergency-lights", "circle-opacity", flashPhase ? 0.55 : 0.15);
      map.setPaintProperty("vehicle-emergency-lights", "circle-radius", flashPhase ? 20 : 14);
    }

    function updateRoutes(vehicles, getOperation) {
      if (!mapReady || !map) return;
      const features = [];
      const endpointFeatures = [];
      for (let i = 0; i < vehicles.length; i++) {
        const v = vehicles[i];
        if (!v.route) continue;
        const op = getOperation(v.incidentId);
        if (op && op.status === "Completed") continue;

        const isRescuing = op && op.status === "Rescue active";
        const typeColor = config.VEHICLE_TYPES[v.type]?.colour || "#38bdf8";
        const routeColor = isRescuing ? "#34d399" : v.isFallback ? "#fbbf24" : typeColor;
        const remainingCoords = v.prepared
          ? geo.sliceRemainingRoute(v.prepared, (v.progress || 0) / 100)
          : v.route;

        if (remainingCoords.length >= 2) {
          features.push({
            type: "Feature",
            properties: { id: v.id, type: v.type, colour: routeColor },
            geometry: { type: "LineString", coordinates: remainingCoords }
          });
        }

        if (v.origin) {
          endpointFeatures.push({
            type: "Feature",
            properties: { role: "origin", colour: routeColor },
            geometry: { type: "Point", coordinates: v.origin }
          });
        }
        if (v.destination) {
          endpointFeatures.push({
            type: "Feature",
            properties: { role: "destination", colour: "#f43f5e" },
            geometry: { type: "Point", coordinates: v.destination }
          });
        }
      }
      map.getSource("routes")?.setData({ type: "FeatureCollection", features });
      map.getSource("route-endpoints")?.setData({ type: "FeatureCollection", features: endpointFeatures });
    }

    function createIncidentMarker(point, text, cssClass) {
      if (!map || typeof mapboxgl === "undefined") return null;
      const rootEl = document.createElement("div");
      rootEl.className = "incident-marker-root";

      const badgeEl = document.createElement("span");
      badgeEl.className = cssClass ? `incident ${cssClass}` : "incident";
      badgeEl.textContent = text;
      rootEl.appendChild(badgeEl);

      return new mapboxgl.Marker({
        element: rootEl,
        anchor: "center"
      })
        .setLngLat(point)
        .addTo(map);
    }

    function setMarkerAppearance(marker, text, cssClass) {
      if (!marker) return;
      const rootEl = marker.getElement();
      const badgeEl = rootEl?.querySelector(".incident") || rootEl;
      if (!badgeEl) return;
      badgeEl.className = cssClass ? `incident ${cssClass}` : "incident";
      badgeEl.textContent = text;
    }

    function flyTo(center, zoom, duration) {
      if (!mapReady || !map) return;
      map.flyTo({
        center,
        zoom,
        pitch: is3DEnabled ? 45 : 0,
        bearing: is3DEnabled ? -12 : 0,
        duration: duration || 550
      });
    }

    function fitBounds(points, maxZoom) {
      if (!mapReady || !map) return;
      const boundsCoords = geo.computeBounds(points);
      if (boundsCoords) {
        map.stop();
        map.fitBounds(boundsCoords, {
          padding: 60,
          pitch: is3DEnabled ? 35 : 0,
          bearing: 0,
          maxZoom: maxZoom || 15.5,
          duration: 650
        });
      }
    }

    function toggle3D() {
      is3DEnabled = !is3DEnabled;
      if (mapReady && map) {
        map.easeTo({ pitch: is3DEnabled ? 45 : 0, bearing: is3DEnabled ? -12 : 0, duration: 450 });
      }
      return is3DEnabled;
    }

    function resetNorth() {
      if (mapReady && map) {
        map.easeTo({ bearing: 0, duration: 350 });
      }
    }

    function setLayerVisibility(layerKey, visible) {
      if (!Object.hasOwn(layerState, layerKey)) return;
      layerState[layerKey] = Boolean(visible);
      if (!mapReady || !map) return;
      const vis = layerState[layerKey] ? "visible" : "none";

      if (layerKey === "routes") {
        ["route-casing", "route-line", "route-endpoints-layer"].forEach((id) => {
          if (map.getLayer(id)) map.setLayoutProperty(id, "visibility", vis);
        });
      } else if (layerKey === "hospitals") {
        ["hospital-markers", "hospital-labels"].forEach((id) => {
          if (map.getLayer(id)) map.setLayoutProperty(id, "visibility", vis);
        });
      } else if (layerKey === "coverage") {
        ["coverage-zones-fill", "coverage-zones-line"].forEach((id) => {
          if (map.getLayer(id)) map.setLayoutProperty(id, "visibility", vis);
        });
      } else if (layerKey === "labels") {
        const layers = map.getStyle()?.layers || [];
        for (let i = 0; i < layers.length; i++) {
          const l = layers[i];
          if (l.type === "symbol" && l.id !== "vehicle-symbols" && l.id !== "hospital-labels") {
            map.setLayoutProperty(l.id, "visibility", vis);
          }
        }
      } else {
        applyVehicleLayerFilter();
      }
    }

    function getCenter() {
      if (!map) return config.CENTER;
      const c = map.getCenter();
      return [c.lng, c.lat];
    }

    return {
      init,
      updateVehicles,
      updateRoutes,
      pulseEmergencyLights,
      createIncidentMarker,
      setMarkerAppearance,
      flyTo,
      fitBounds,
      toggle3D,
      resetNorth,
      setLayerVisibility,
      getCenter,
      isReady: () => mapReady
    };
  }

  return { getVehicleSvg, createVehicleImage, createMapView };
});
