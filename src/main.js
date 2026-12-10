(function (root) {
  "use strict";

  const SR = root.SwarmRelief;
  if (!SR || typeof document === "undefined") return;

  const tracker = SR.createErrorTracker({ maxEntries: 120 });
  tracker.attachGlobalHandlers(root);

  const ui = SR.createUIController(document);
  const $ = ui.$;
  const engine = SR.createSwarmEngine();
  const router = SR.createRouter({
    tracker,
    getToken: () => SR.getMapboxToken()
  });

  let map = null;
  let mapReady = false;
  let pendingIncident = null;
  let pendingMarker = null;
  const opMarkers = new Map();
  let activeOpId = null;
  let rafId = null;
  let lastFrameTime = 0;
  let rescueIntervalId = null;
  let pendingSnapController = null;
  let currentLogFilter = "all";

  // Pre-allocated GeoJSON structure to avoid per-frame object churn.
  const vehicleFeatures = engine.getVehicles().map((v) => ({
    type: "Feature",
    properties: { id: v.id, type: v.type, bearing: v.bearing },
    geometry: { type: "Point", coordinates: [v.lng, v.lat] }
  }));
  const vehicleCollection = { type: "FeatureCollection", features: vehicleFeatures };

  function syncDiagnostics() {
    ui.renderErrorLog(tracker.list(), tracker.counts(), currentLogFilter);
  }

  tracker.subscribe(syncDiagnostics);

  function createVehicleImage(type) {
    const canvas = document.createElement("canvas");
    canvas.width = 160;
    canvas.height = 90;
    const ctx = canvas.getContext("2d");
    if (!ctx) return null;

    const spec = SR.VEHICLE_TYPES[type];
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

  function updateVehicleSource() {
    if (!mapReady || !map) return;
    const vehicles = engine.getVehicles();
    for (let i = 0; i < vehicles.length; i++) {
      const v = vehicles[i];
      const f = vehicleFeatures[i];
      f.properties.bearing = v.bearing;
      f.geometry.coordinates[0] = v.lng;
      f.geometry.coordinates[1] = v.lat;
    }
    map.getSource("vehicles")?.setData(vehicleCollection);
  }

  function updateRouteSource() {
    if (!mapReady || !map) return;
    const vehicles = engine.getVehicles();
    const features = [];
    for (let i = 0; i < vehicles.length; i++) {
      const v = vehicles[i];
      if (!v.route) continue;
      const op = engine.getOperation(v.incidentId);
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

  function setMarkerAppearance(marker, text, cssClass) {
    if (!marker) return;
    const elem = marker.getElement();
    elem.className = cssClass ? `incident ${cssClass}` : "incident";
    elem.textContent = text;
  }

  function createIncidentMarker(point, text, cssClass) {
    if (!map || typeof mapboxgl === "undefined") return null;
    const elem = document.createElement("div");
    elem.className = cssClass ? `incident ${cssClass}` : "incident";
    elem.textContent = text;

    return new mapboxgl.Marker({
      element: elem,
      anchor: "center",
      pitchAlignment: "map",
      rotationAlignment: "map"
    })
      .setLngLat(point)
      .addTo(map);
  }

  function refreshDispatchButton() {
    const btn = $("dispatch");
    if (!btn) return;
    const checked = ui.getCheckedServiceTypes();
    if (!pendingIncident) {
      btn.disabled = true;
      btn.textContent = "Select a location to dispatch";
    } else if (checked.length === 0) {
      btn.disabled = true;
      btn.textContent = "Select at least 1 service";
    } else {
      btn.disabled = false;
      btn.textContent = "Dispatch swarm";
    }
  }

  function refreshActivePanel() {
    const availEl = $("available");
    if (availEl) availEl.textContent = String(engine.countAvailable());

    const rescuedEl = $("rescued");
    if (rescuedEl) rescuedEl.textContent = String(engine.totalRescued());

    const ops = engine.getOperations();
    ui.renderActiveOperations(
      ops,
      activeOpId,
      (opId) => {
        activeOpId = opId;
        refreshActivePanel();
      },
      (opId) => releaseOperation(opId)
    );

    const activeOp = activeOpId ? engine.getOperation(activeOpId) : ops[ops.length - 1] || null;
    if (!activeOp) {
      $("status").textContent = pendingIncident ? "Ready" : "Standby";
      $("eta").textContent = "--";
      ui.setProgress(0);
      ui.updateUnitsIncremental([]);
      if (!pendingIncident) {
        $("stage").textContent = "Select an emergency location on the map or via Quick Zone.";
      }
      return;
    }

    activeOpId = activeOp.id;
    const opVehicles = engine.getVehicles().filter((v) => v.incidentId === activeOp.id);
    ui.updateUnitsIncremental(opVehicles);
    ui.setProgress(activeOp.progressPct);

    $("status").textContent = activeOp.status;
    if (activeOp.status === "En route") {
      const mins = Math.max(1, Math.ceil((activeOp.etaSeconds || activeOp.maxRouteDuration) / 60));
      $("eta").textContent = `${mins} min`;
      $("stage").textContent = `${activeOp.id}: ${opVehicles.length} units en route (${activeOp.rescued}/${activeOp.peopleTotal} rescued).`;
    } else if (activeOp.status === "Rescue active") {
      $("eta").textContent = "Arrived";
      $("stage").textContent = `${activeOp.id}: ${activeOp.rescued} of ${activeOp.peopleTotal} people moved to safety.`;
    } else if (activeOp.status === "Completed") {
      $("eta").textContent = "Complete";
      $("stage").textContent = `${activeOp.id}: Rescue complete. Click "Return units" to redeploy fleet.`;
    }
  }

  function applyRecommendedServices() {
    const etype = SR.sanitizeEmergencyType($("etype")?.value);
    const recommended = new Set(SR.EMERGENCY_PROFILES[etype] || []);
    const avail = engine.availableSummary();
    ui.renderServices(avail, null, recommended);
    refreshDispatchButton();
  }

  function syncRouteModeBadge(usedFallback) {
    const badge = $("routeModeBadge");
    if (!badge) return;
    if (usedFallback) {
      badge.textContent = "● Fallback corridor active";
      badge.className = "badge warn";
    } else {
      badge.textContent = "● Road-only dispatch";
      badge.className = "badge live";
    }
  }

  async function selectPoint(rawPoint, labelText) {
    if (!SR.isValidCoordinate(rawPoint)) {
      tracker.warn("location", "Ignored invalid coordinate selection.");
      ui.showToast("Invalid coordinates selected.", "error");
      return;
    }

    if (!SR.isWithinBounds(rawPoint, SR.HYDERABAD_BOUNDS)) {
      tracker.warn(
        "location",
        "Rejected coordinates outside Hyderabad city bounds.",
        `${rawPoint[1].toFixed(4)}, ${rawPoint[0].toFixed(4)}`
      );
      ui.showToast("Location must be inside Hyderabad city bounds.", "error");
      return;
    }

    if (pendingSnapController) {
      pendingSnapController.abort(new Error("Superseded by newer selection"));
    }
    pendingSnapController = new AbortController();
    const signal = pendingSnapController.signal;

    $("status").textContent = "Locating";
    $("stage").textContent = "Snapping selected point to drivable road network…";

    try {
      const allowFallback = Boolean($("allowFallback")?.checked);
      const snapped = await router.snapToRoad(rawPoint, { signal, allowFallback });
      if (signal.aborted) return;

      pendingIncident = snapped.point;
      pendingMarker?.remove();
      pendingMarker = createIncidentMarker(pendingIncident, "STAGED EMERGENCY");
      ui.setLocationSelected(
        pendingIncident,
        snapped.isFallback ? `${labelText || "Location"} (exact coords)` : labelText || "Road location selected"
      );

      if (!activeOpId) {
        $("status").textContent = "Ready";
        $("stage").textContent = "Choose severity, services, and click Dispatch swarm.";
      }
      refreshDispatchButton();

      if (mapReady && map) {
        map.flyTo({ center: pendingIncident, zoom: 14.8, pitch: 0, bearing: 0, duration: 550 });
      }
      syncRouteModeBadge(snapped.isFallback);
    } catch (err) {
      if (signal.aborted) return;
      tracker.error("snap", err, "Failed to snap point to road");
      if (!activeOpId) {
        $("status").textContent = "Standby";
        $("stage").textContent = "Select a point closer to a drivable road.";
      }
      ui.showToast(err.message, "error");
    }
  }

  function startAnimationLoop() {
    if (rafId !== null) return;
    lastFrameTime = performance.now();

    function tick(now) {
      const dtRealSeconds = Math.min(0.25, Math.max(0, (now - lastFrameTime) / 1000));
      lastFrameTime = now;
      const simSpeed = Number($("simSpeed")?.value) || 25;
      const deltaSimSeconds = dtRealSeconds * simSpeed;

      const ops = engine.getOperations();
      let anyEnRoute = false;

      for (let i = 0; i < ops.length; i++) {
        const op = ops[i];
        if (op.status !== "En route") continue;
        anyEnRoute = true;

        const res = engine.stepMovement(op.id, deltaSimSeconds);
        if (res && res.allArrived) {
          const marker = opMarkers.get(op.id);
          setMarkerAppearance(marker, `${op.id} RESCUING`, "complete");
          updateRouteSource();
          tracker.info("dispatch", `${op.id}: All ${res.vehicles.length} units arrived on scene.`);
        }
      }

      updateVehicleSource();
      refreshActivePanel();

      if (anyEnRoute) {
        rafId = requestAnimationFrame(tick);
      } else {
        rafId = null;
      }
    }

    rafId = requestAnimationFrame(tick);
  }

  function ensureRescueTimer() {
    if (rescueIntervalId !== null) return;
    rescueIntervalId = setInterval(() => {
      const ops = engine.getOperations();
      let anyActiveRescue = false;

      for (let i = 0; i < ops.length; i++) {
        const op = ops[i];
        if (op.status !== "Rescue active") continue;
        anyActiveRescue = true;
        const res = engine.stepRescue(op.id);
        if (res && res.completed) {
          const marker = opMarkers.get(op.id);
          setMarkerAppearance(marker, `${op.id} COMPLETE`, "complete");
          tracker.info("rescue", `${op.id}: All ${op.peopleTotal} people rescued.`);
          ui.showToast(`${op.id} rescue completed!`);
        }
      }

      refreshActivePanel();

      if (!anyActiveRescue) {
        const stillNeedsTimer = engine
          .getOperations()
          .some((op) => op.status === "En route" || op.status === "Rescue active");
        if (!stillNeedsTimer) {
          clearInterval(rescueIntervalId);
          rescueIntervalId = null;
        }
      }
    }, 850);
  }

  async function dispatchSwarm() {
    if (!pendingIncident) {
      ui.showToast("Select an emergency location first.", "error");
      return;
    }

    const selectedTypes = ui.getCheckedServiceTypes();
    if (selectedTypes.length === 0) {
      ui.showToast("Select at least one available service.", "error");
      return;
    }

    const peopleCount = SR.sanitizeCasualties($("people")?.value);
    if ($("people")) $("people").value = String(peopleCount);

    const severity = SR.sanitizeSeverity($("severity")?.value);
    const emergencyType = SR.sanitizeEmergencyType($("etype")?.value);
    const autoSwarm = Boolean($("autoSwarm")?.checked);
    const allowFallback = Boolean($("allowFallback")?.checked);

    const chosen = SR.selectSwarmVehicles(engine.getVehicles(), selectedTypes, pendingIncident, {
      autoSwarm,
      peopleCount,
      severity
    });

    if (chosen.length === 0) {
      tracker.warn("dispatch", "No available units matched the selected services.");
      ui.showToast("No available units left. Return units from an operation or reset.", "error");
      return;
    }

    const dispatchBtn = $("dispatch");
    dispatchBtn.disabled = true;
    $("status").textContent = "Routing";
    $("stage").textContent = `Routing ${chosen.length} swarm units…`;

    try {
      const { destination, routes } = await router.fetchSwarmRoutes(chosen, pendingIncident, {
        allowFallback
      });

      const op = engine.assignRoutesToOperation({
        incident: destination,
        vehicles: chosen,
        routes,
        peopleCount,
        severity,
        emergencyType
      });

      pendingMarker?.remove();
      pendingMarker = null;
      pendingIncident = null;
      ui.setLocationSelected(null);

      const marker = createIncidentMarker(destination, `${op.id} EN ROUTE`, "active");
      opMarkers.set(op.id, marker);
      activeOpId = op.id;

      syncRouteModeBadge(op.usedFallback);
      tracker.info(
        "dispatch",
        `${op.id} dispatched ${chosen.length} units (${emergencyType}, ${severity}, ${peopleCount} people).`,
        op.usedFallback ? "Fallback arterial route used" : "Live Mapbox road route"
      );

      ui.updateServiceAvailability(engine.availableSummary());
      updateVehicleSource();
      updateRouteSource();
      refreshActivePanel();
      refreshDispatchButton();

      if (mapReady && map) {
        const allPts = [];
        chosen.forEach((v) => v.route.forEach((p) => allPts.push(p)));
        const boundsCoords = SR.computeBounds(allPts);
        if (boundsCoords) {
          map.stop();
          map.fitBounds(boundsCoords, { padding: 60, pitch: 0, bearing: 0, maxZoom: 15.5, duration: 650 });
        }
      }

      startAnimationLoop();
      ensureRescueTimer();
    } catch (err) {
      tracker.error("dispatch", err, "Swarm dispatch aborted");
      $("status").textContent = "Routing failed";
      $("stage").textContent = "No vehicle moved because a valid road route could not be obtained.";
      ui.showToast(err.message, "error");
      refreshDispatchButton();
    }
  }

  function releaseOperation(opId) {
    const marker = opMarkers.get(opId);
    marker?.remove();
    opMarkers.delete(opId);

    const count = engine.releaseOperationUnits(opId);
    if (activeOpId === opId) {
      const remaining = engine.getOperations();
      activeOpId = remaining.length > 0 ? remaining[remaining.length - 1].id : null;
    }

    tracker.info("fleet", `Returned ${count} units from ${opId} to base.`);
    ui.updateServiceAvailability(engine.availableSummary());
    updateVehicleSource();
    updateRouteSource();
    refreshActivePanel();
    refreshDispatchButton();
  }

  function resetAll() {
    if (pendingSnapController) {
      pendingSnapController.abort(new Error("Reset"));
      pendingSnapController = null;
    }
    if (rafId !== null) {
      cancelAnimationFrame(rafId);
      rafId = null;
    }
    if (rescueIntervalId !== null) {
      clearInterval(rescueIntervalId);
      rescueIntervalId = null;
    }

    pendingMarker?.remove();
    pendingMarker = null;
    pendingIncident = null;

    opMarkers.forEach((m) => m.remove());
    opMarkers.clear();
    activeOpId = null;

    engine.resetAll();
    ui.setLocationSelected(null);
    applyRecommendedServices();
    updateVehicleSource();
    updateRouteSource();
    syncRouteModeBadge(false);
    refreshActivePanel();
    refreshDispatchButton();

    if (mapReady && map) {
      map.flyTo({ center: SR.CENTER, zoom: 12.2, pitch: 0, bearing: 0, duration: 600 });
    }
    tracker.info("system", "Fleet and operations reset.");
  }

  function initMap() {
    if (typeof mapboxgl === "undefined") {
      tracker.error("mapbox", "Mapbox GL JS library failed to load; running in controls-only mode.");
      $("stage").textContent = "Mapbox offline: use Quick Hyderabad Zone or manual coordinates.";
      return;
    }

    try {
      mapboxgl.accessToken = SR.getMapboxToken();
      map = new mapboxgl.Map({
        container: "map",
        style: "mapbox://styles/mapbox/satellite-streets-v12",
        center: SR.CENTER,
        zoom: 12.2,
        minZoom: SR.HYDERABAD_MAP_CONSTRAINTS.minZoom,
        maxZoom: SR.HYDERABAD_MAP_CONSTRAINTS.maxZoom,
        maxBounds: SR.HYDERABAD_MAP_CONSTRAINTS.maxBounds,
        renderWorldCopies: SR.HYDERABAD_MAP_CONSTRAINTS.renderWorldCopies,
        pitch: 0,
        bearing: 0,
        antialias: true
      });

      map.addControl(new mapboxgl.NavigationControl(), "bottom-right");
      map.addControl(new mapboxgl.FullscreenControl(), "bottom-right");

      map.on("load", () => {
        mapReady = true;
        const styleLayers = map.getStyle().layers || [];
        const labelLayer = styleLayers.find((layer) => layer.type === "symbol" && layer.layout?.["text-field"]);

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
                "fill-extrusion-height": ["interpolate", ["linear"], ["zoom"], 14, 0, 15, ["coalesce", ["get", "height"], 12]],
                "fill-extrusion-base": ["interpolate", ["linear"], ["zoom"], 14, 0, 15, ["coalesce", ["get", "min_height"], 0]],
                "fill-extrusion-opacity": 0.7
              }
            },
            labelLayer?.id
          );
        }

        Object.keys(SR.VEHICLE_TYPES).forEach((type) => {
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

        ui.showToast(`${engine.getVehicles().length} Hyderabad emergency vehicles ready.`);
      });

      map.on("click", (event) => {
        selectPoint([event.lngLat.lng, event.lngLat.lat], "Road location selected");
      });

      map.on("error", (event) => {
        const msg = event?.error?.message || "Mapbox map error";
        tracker.error("mapbox", msg);
      });

      const canvas = map.getCanvas();
      canvas?.addEventListener("webglcontextlost", () => {
        tracker.error("webgl", "WebGL map context lost.");
      });
    } catch (err) {
      tracker.error("mapbox", err, "Map initialization failed");
      $("stage").textContent = "Map failed to initialize; use Quick Zone or coordinate inputs.";
    }
  }

  function bindEvents() {
    ui.renderZones();
    ui.renderQuickChips((zone) => {
      if ($("zoneSelect")) $("zoneSelect").value = zone.id;
      selectPoint([zone.lng, zone.lat], zone.name);
    });
    applyRecommendedServices();
    refreshActivePanel();

    $("etype")?.addEventListener("change", applyRecommendedServices);
    $("services")?.addEventListener("change", refreshDispatchButton);
    $("dispatch")?.addEventListener("click", dispatchSwarm);
    $("reset")?.addEventListener("click", resetAll);

    $("clear")?.addEventListener("click", () => {
      pendingMarker?.remove();
      pendingMarker = null;
      pendingIncident = null;
      ui.setLocationSelected(null);
      refreshDispatchButton();
      refreshActivePanel();
    });

    $("applyZone")?.addEventListener("click", () => {
      const zoneId = $("zoneSelect")?.value;
      const zone = SR.HYDERABAD_ZONES.find((z) => z.id === zoneId);
      if (!zone) {
        ui.showToast("Please pick a Hyderabad zone first.", "error");
        return;
      }
      selectPoint([zone.lng, zone.lat], zone.name);
    });

    $("applyCoords")?.addEventListener("click", () => {
      const latRaw = ($("latInput")?.value || "").trim();
      const lngRaw = ($("lngInput")?.value || "").trim();
      const lat = Number(latRaw);
      const lng = Number(lngRaw);
      if (!latRaw || !lngRaw || !SR.isValidCoordinate([lng, lat])) {
        tracker.warn("validation", "User entered invalid lat/lng coordinates.");
        ui.showToast("Enter valid latitude (-90..90) and longitude (-180..180).", "error");
        return;
      }
      selectPoint([lng, lat], "Custom coordinates");
    });

    $("useMapCenter")?.addEventListener("click", () => {
      const center = map ? map.getCenter() : { lng: SR.CENTER[0], lat: SR.CENTER[1] };
      selectPoint([center.lng, center.lat], "Map center");
    });

    $("changeLocation")?.addEventListener("click", () => {
      ui.showToast("Click a road on the map or pick a Quick Zone.");
      $("map")?.scrollIntoView({ behavior: "smooth", block: "start" });
    });

    $("locate")?.addEventListener("click", () => {
      if (!mapReady || !map) {
        ui.showToast("Map is not ready yet.", "error");
        return;
      }
      const pts = engine.getVehicles().map((v) => [v.lng, v.lat]);
      const bounds = SR.computeBounds(pts);
      if (bounds) {
        map.fitBounds(bounds, { padding: 55, pitch: 0, bearing: 0, duration: 650 });
      }
    });

    $("toggleDiagnostics")?.addEventListener("click", () => {
      const panel = $("diagnosticsPanel");
      if (!panel) return;
      const willOpen = panel.hasAttribute("hidden");
      if (willOpen) {
        panel.removeAttribute("hidden");
        $("toggleDiagnostics").setAttribute("aria-expanded", "true");
      } else {
        panel.setAttribute("hidden", "");
        $("toggleDiagnostics").setAttribute("aria-expanded", "false");
      }
    });

    $("closeDiagnostics")?.addEventListener("click", () => {
      $("diagnosticsPanel")?.setAttribute("hidden", "");
      $("toggleDiagnostics")?.setAttribute("aria-expanded", "false");
    });

    $("logFilter")?.addEventListener("change", (e) => {
      currentLogFilter = e.target.value;
      syncDiagnostics();
    });

    $("clearErrors")?.addEventListener("click", () => {
      tracker.clear();
      ui.showToast("Diagnostic log cleared.");
    });

    $("exportErrors")?.addEventListener("click", () => {
      const blob = new Blob([tracker.toJSON()], { type: "application/json" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `swarmrelief-diagnostics-${Date.now()}.json`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
    });

    const dialog = $("tokenDialog");
    $("openSettings")?.addEventListener("click", () => {
      if ($("tokenInput")) $("tokenInput").value = SR.getMapboxToken();
      if (dialog && typeof dialog.showModal === "function") dialog.showModal();
    });

    $("closeTokenDialog")?.addEventListener("click", () => {
      dialog?.close?.();
    });

    $("saveToken")?.addEventListener("click", () => {
      try {
        const updated = SR.setMapboxToken($("tokenInput")?.value || "");
        if (typeof mapboxgl !== "undefined") mapboxgl.accessToken = updated;
        router.clearCache();
        tracker.info("config", "Updated Mapbox public access token.");
        ui.showToast("Mapbox token updated.");
        dialog?.close?.();
      } catch (err) {
        tracker.warn("config", err.message);
        ui.showToast(err.message, "error");
      }
    });

    $("resetToken")?.addEventListener("click", () => {
      SR.clearMapboxToken();
      const def = SR.getMapboxToken();
      if ($("tokenInput")) $("tokenInput").value = def;
      if (typeof mapboxgl !== "undefined") mapboxgl.accessToken = def;
      router.clearCache();
      tracker.info("config", "Restored default demo Mapbox token.");
      ui.showToast("Restored default token.");
    });

    root.addEventListener("offline", () => {
      tracker.warn("network", "Browser went offline; fallback corridor routing will be used if enabled.");
      ui.showToast("Offline detected.", "error");
    });

    root.addEventListener("online", () => {
      tracker.info("network", "Network connection restored.");
    });
  }

  document.addEventListener("DOMContentLoaded", () => {
    bindEvents();
    initMap();
  });
})(typeof globalThis !== "undefined" ? globalThis : this);
