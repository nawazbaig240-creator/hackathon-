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

  function createVehicleImage(type, doc) {
    const documentRef = doc || (typeof document !== "undefined" ? document : null);
    if (!documentRef) return null;
    const canvas = documentRef.createElement("canvas");
    canvas.width = 160;
    canvas.height = 90;
    const ctx = canvas.getContext("2d");
    if (!ctx) return null;

    const spec = config.VEHICLE_TYPES[type];
    ctx.scale(2, 2);
    ctx.fillStyle = spec.colour;
    ctx.strokeStyle = "#06110b";
    ctx.lineWidth = 2;

    ctx.beginPath();
    if (typeof ctx.roundRect === "function") {
      ctx.roundRect(5, 11, 51, 22, 5);
    } else {
      ctx.rect(5, 11, 51, 22);
    }
    ctx.fill();
    ctx.stroke();

    ctx.beginPath();
    ctx.moveTo(56, 14);
    ctx.lineTo(72, 22);
    ctx.lineTo(56, 30);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    ctx.fillStyle = "#06110b";
    ctx.font = "800 8px Inter, sans-serif";
    ctx.textAlign = "center";
    ctx.fillText(spec.short, 31, 25);

    ctx.beginPath();
    ctx.arc(18, 34, 4, 0, Math.PI * 2);
    ctx.arc(50, 34, 4, 0, Math.PI * 2);
    ctx.fill();

    return ctx.getImageData(0, 0, canvas.width, canvas.height);
  }

  function createMapView(options) {
    const opts = options || {};
    const tracker = opts.tracker || null;
    let map = null;
    let mapReady = false;
    let vehicleFeatures = [];
    let vehicleCollection = { type: "FeatureCollection", features: [] };

    function init(initialVehicles) {
      vehicleFeatures = initialVehicles.map((v) => ({
        type: "Feature",
        properties: { id: v.id, type: v.type, bearing: v.bearing },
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
          style: "mapbox://styles/mapbox/satellite-streets-v12",
          center: config.CENTER,
          zoom: 12.2,
          minZoom: config.HYDERABAD_MAP_CONSTRAINTS.minZoom,
          maxZoom: config.HYDERABAD_MAP_CONSTRAINTS.maxZoom,
          maxBounds: config.HYDERABAD_MAP_CONSTRAINTS.maxBounds,
          renderWorldCopies: config.HYDERABAD_MAP_CONSTRAINTS.renderWorldCopies,
          pitch: 0,
          bearing: 0,
          antialias: true
        });

        map.addControl(new mapboxgl.NavigationControl(), "bottom-right");
        map.addControl(new mapboxgl.FullscreenControl(), "bottom-right");

        map.on("load", () => {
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
                minzoom: 14,
                paint: {
                  "fill-extrusion-color": "#819087",
                  "fill-extrusion-height": [
                    "interpolate",
                    ["linear"],
                    ["zoom"],
                    14,
                    0,
                    15,
                    ["coalesce", ["get", "height"], 12]
                  ],
                  "fill-extrusion-base": [
                    "interpolate",
                    ["linear"],
                    ["zoom"],
                    14,
                    0,
                    15,
                    ["coalesce", ["get", "min_height"], 0]
                  ],
                  "fill-extrusion-opacity": 0.7
                }
              },
              labelLayer?.id
            );
          }

          Object.keys(config.VEHICLE_TYPES).forEach((type) => {
            const img = createVehicleImage(type);
            if (img && !map.hasImage(`vehicle-${type}`)) {
              map.addImage(`vehicle-${type}`, img, { pixelRatio: 2 });
            }
          });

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
            paint: { "line-color": ["get", "colour"], "line-width": 5, "line-opacity": 1 }
          });

          map.addSource("vehicles", {
            type: "geojson",
            data: vehicleCollection
          });

          map.addLayer({
            id: "vehicle-symbols",
            type: "symbol",
            source: "vehicles",
            layout: {
              "icon-image": ["concat", "vehicle-", ["get", "type"]],
              "icon-size": 0.56,
              "icon-allow-overlap": true,
              "icon-ignore-placement": true,
              "icon-pitch-alignment": "map",
              "icon-rotation-alignment": "map",
              "icon-rotate": ["get", "bearing"]
            }
          });

          opts.onLoad?.();
        });

        map.on("click", (event) => {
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
        f.geometry.coordinates[0] = v.lng;
        f.geometry.coordinates[1] = v.lat;
      }
      map.getSource("vehicles")?.setData(vehicleCollection);
    }

    function updateRoutes(vehicles, getOperation) {
      if (!mapReady || !map) return;
      const features = [];
      for (let i = 0; i < vehicles.length; i++) {
        const v = vehicles[i];
        if (!v.route) continue;
        const op = getOperation(v.incidentId);
        const isDone = op && (op.status === "Rescue active" || op.status === "Completed");
        features.push({
          type: "Feature",
          properties: {
            id: v.id,
            colour: isDone ? "#34d399" : v.isFallback ? "#fbbf24" : "#f43f5e"
          },
          geometry: {
            type: "LineString",
            coordinates: v.route
          }
        });
      }
      map.getSource("routes")?.setData({ type: "FeatureCollection", features });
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
      map.flyTo({ center, zoom, pitch: 0, bearing: 0, duration: duration || 550 });
    }

    function fitBounds(points, maxZoom) {
      if (!mapReady || !map) return;
      const boundsCoords = geo.computeBounds(points);
      if (boundsCoords) {
        map.stop();
        map.fitBounds(boundsCoords, {
          padding: 60,
          pitch: 0,
          bearing: 0,
          maxZoom: maxZoom || 15.5,
          duration: 650
        });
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
      createIncidentMarker,
      setMarkerAppearance,
      flyTo,
      fitBounds,
      getCenter,
      isReady: () => mapReady
    };
  }

  return { createVehicleImage, createMapView };
});
