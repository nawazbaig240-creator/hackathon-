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

  const mapView = SR.createMapView({
    containerId: "map",
    tracker,
    getVehicleById: (id) => engine.getVehicles().find((v) => v.id === id) || null,
    onLoad: () => ui.showToast(`${engine.getVehicles().length} Hyderabad emergency vehicles ready.`),
    onMapClick: (point) => selectPoint(point, "Road location selected"),
    onOfflineFallback: () => {
      $("stage").textContent = "Mapbox offline: use Quick Hyderabad Zone or manual coordinates.";
    }
  });

  let pendingIncident = null;
  let pendingMarker = null;
  let pendingRecommendation = null;
  const opMarkers = new Map();
  let activeOpId = null;
  let rafId = null;
  let lastFrameTime = 0;
  let lastRouteSyncTime = 0;
  let isPaused = false;
  let rescueIntervalId = null;
  let pendingSnapController = null;
  let currentLogFilter = "all";
  let trackingMode = "sim";
  const queueFilters = { search: "", filter: "all", category: "all" };
  const notifications = [];
  let pendingConfirmAction = null;

  function pushNotification(level, title, message) {
    notifications.unshift({
      id: `${Date.now()}-${Math.random().toString(16).slice(2, 6)}`,
      level,
      title,
      message,
      at: new Date().toISOString()
    });
    if (notifications.length > 60) notifications.length = 60;
    ui.renderNotifications(notifications);
  }

  function openConfirmDialog(message, onConfirm) {
    const dlg = $("confirmDialog");
    const msgEl = $("confirmDialogMessage");
    if (msgEl) msgEl.textContent = message;
    pendingConfirmAction = onConfirm;
    if (dlg && typeof dlg.showModal === "function") {
      dlg.showModal();
    } else if (typeof onConfirm === "function") {
      onConfirm();
    }
  }

  function syncDiagnostics() {
    ui.renderErrorLog(tracker.list(), tracker.counts(), currentLogFilter);
  }

  tracker.subscribe(syncDiagnostics);

  function updateVehicleSource() {
    mapView.updateVehicles(engine.getVehicles());
  }

  function updateRouteSource() {
    mapView.updateRoutes(engine.getVehicles(), (id) => engine.getOperation(id));
  }

  function refreshSwarmPreview() {
    const selectedTypes = ui.getCheckedServiceTypes();
    const peopleCount = SR.sanitizeCasualties($("people")?.value);
    const severity = SR.sanitizeSeverity($("severity")?.value);
    const autoSwarm = Boolean($("autoSwarm")?.checked);
    const plan = SR.computeSwarmPlan(
      selectedTypes,
      peopleCount,
      severity,
      engine.availableSummary(),
      autoSwarm
    );
    ui.updateSwarmPreview(plan, autoSwarm);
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

    const relocateBtn = $("relocateIncident");
    if (relocateBtn) {
      const activeOp = activeOpId ? engine.getOperation(activeOpId) : null;
      const canRelocate = Boolean(pendingIncident && activeOp && activeOp.status === "En route");
      relocateBtn.hidden = !canRelocate;
    }
  }

  function refreshActivePanel() {
    const availEl = $("available");
    if (availEl) availEl.textContent = String(engine.countAvailable());

    const rescuedEl = $("rescued");
    if (rescuedEl) rescuedEl.textContent = String(engine.totalRescued());

    const ops = engine.getOperations();
    const vehicles = engine.getVehicles();
    const activeOpsList = ops.filter((o) => o.status !== "Completed");
    const criticalOpsList = activeOpsList.filter((o) => o.severity === "Critical");
    const enRouteVehicles = vehicles.filter((v) => v.status === "Responding");
    const avgEtaSecs =
      activeOpsList.length > 0
        ? Math.round(
            activeOpsList.reduce((sum, o) => sum + (o.etaSeconds || o.maxRouteDuration || 0), 0) /
              activeOpsList.length
          )
        : 0;
    const workloadPct = Math.min(100, Math.round(((vehicles.length - engine.countAvailable()) / vehicles.length) * 100));

    ui.updateCommandMetrics({
      activeIncidents: activeOpsList.length,
      criticalIncidents: criticalOpsList.length,
      availableVehicles: engine.countAvailable(),
      enRouteVehicles: enRouteVehicles.length,
      avgResponseText: avgEtaSecs > 0 ? `${Math.max(1, Math.ceil(avgEtaSecs / 60))}m` : "--",
      workloadPct,
      mode: trackingMode
    });

    ui.renderIncidentQueue(ops, activeOpId, queueFilters, (opId) => {
      activeOpId = opId;
      const selected = engine.getOperation(opId);
      if (selected && mapView.isReady()) {
        mapView.flyTo(selected.point, 14.2, 550);
      }
      refreshActivePanel();
    });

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
      ui.renderInspector(null, [], null, trackingMode);
      if ($("actionRecommendBtn")) $("actionRecommendBtn").disabled = !pendingIncident;
      if ($("actionViewRouteBtn")) $("actionViewRouteBtn").disabled = true;
      if ($("actionCompleteBtn")) $("actionCompleteBtn").disabled = true;
      if (!pendingIncident) {
        $("stage").textContent = "Select an emergency location on the map or via Quick Zone.";
      }
      return;
    }

    activeOpId = activeOp.id;
    const opVehicles = vehicles.filter((v) => v.incidentId === activeOp.id);
    ui.updateUnitsIncremental(opVehicles);
    ui.setProgress(activeOp.progressPct);
    ui.renderInspector(
      activeOp,
      opVehicles,
      {
        summary: `${activeOp.emergencyType} (${activeOp.severity}) with ${activeOp.peopleTotal} reported casualties.`,
        recommendedServices: SR.EMERGENCY_PROFILES[activeOp.emergencyType] || ["Ambulance"]
      },
      trackingMode
    );
    if ($("actionRecommendBtn")) $("actionRecommendBtn").disabled = !pendingIncident;
    if ($("actionViewRouteBtn")) $("actionViewRouteBtn").disabled = opVehicles.length === 0;
    if ($("actionCompleteBtn")) $("actionCompleteBtn").disabled = false;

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
    refreshSwarmPreview();
  }

  function syncRouteModeBadge(profileOrFallback) {
    const badge = $("routeModeBadge");
    if (!badge) return;
    if (profileOrFallback === true || profileOrFallback === "fallback") {
      badge.textContent = "● Fallback corridor active";
      badge.className = "badge warn";
    } else if (profileOrFallback === "driving") {
      badge.textContent = "● Standard road routing";
      badge.className = "badge live";
    } else {
      badge.textContent = "● Live traffic routing";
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
      pendingMarker = mapView.createIncidentMarker(pendingIncident, "STAGED EMERGENCY");
      ui.setLocationSelected(
        pendingIncident,
        snapped.isFallback ? `${labelText || "Location"} (exact coords)` : labelText || "Road location selected"
      );

      if (!activeOpId) {
        $("status").textContent = "Ready";
        $("stage").textContent = "Choose severity, services, and click Dispatch swarm.";
      }
      refreshDispatchButton();

      mapView.flyTo(pendingIncident, 14.8, 550);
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

  function syncSimButtons() {
    const pauseBtn = $("pauseSim");
    const stopBtn = $("stopSim");
    const hasEnRoute = engine.getOperations().some((op) => op.status === "En route");
    if (pauseBtn) {
      pauseBtn.disabled = !hasEnRoute;
      pauseBtn.textContent = isPaused ? "Resume" : "Pause";
    }
    if (stopBtn) {
      stopBtn.disabled = engine.getOperations().length === 0;
    }
  }

  function pauseAnimation() {
    isPaused = true;
    if (rafId !== null) {
      cancelAnimationFrame(rafId);
      rafId = null;
    }
    syncSimButtons();
  }

  function resumeAnimation() {
    isPaused = false;
    syncSimButtons();
    startAnimationLoop();
  }

  function stopAnimation() {
    isPaused = false;
    if (rafId !== null) {
      cancelAnimationFrame(rafId);
      rafId = null;
    }
    if (rescueIntervalId !== null) {
      clearInterval(rescueIntervalId);
      rescueIntervalId = null;
    }
    const ops = engine.getOperations();
    for (let i = 0; i < ops.length; i++) {
      releaseOperation(ops[i].id);
    }
    syncSimButtons();
  }

  function startAnimationLoop() {
    if (rafId !== null || isPaused) return;
    lastFrameTime = performance.now();
    lastRouteSyncTime = lastFrameTime;

    function tick(now) {
      if (isPaused) {
        rafId = null;
        return;
      }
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
          mapView.setMarkerAppearance(marker, `${op.id} RESCUING`, "complete");
          updateRouteSource();
          tracker.info("dispatch", `${op.id}: All ${res.vehicles.length} units arrived on scene.`);
        }
      }

      updateVehicleSource();
      mapView.pulseEmergencyLights(now);
      if (now - lastRouteSyncTime >= 150) {
        lastRouteSyncTime = now;
        updateRouteSource();
      }
      refreshActivePanel();
      syncSimButtons();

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
          mapView.setMarkerAppearance(marker, `${op.id} COMPLETE`, "complete");
          updateRouteSource();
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

  async function executeDispatch(chosen, analysis, allowFallback, dispatchMode) {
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
        peopleCount: analysis.peopleCount,
        severity: analysis.severity,
        emergencyType: analysis.emergencyType
      });

      engine.recordDispatchDecision({
        incidentId: op.id,
        mode: dispatchMode,
        vehicleIds: chosen.map((v) => v.id),
        emergencyType: analysis.emergencyType,
        severity: analysis.severity
      });

      pendingRecommendation = null;
      ui.renderRecommendation(null);
      pendingMarker?.remove();
      pendingMarker = null;
      pendingIncident = null;
      ui.setLocationSelected(null);

      const marker = mapView.createIncidentMarker(destination, `${op.id} EN ROUTE`, "active");
      opMarkers.set(op.id, marker);
      activeOpId = op.id;

      syncRouteModeBadge(op.profileUsed || op.usedFallback);
      tracker.info(
        "dispatch",
        `${op.id} dispatched ${chosen.length} units (${analysis.emergencyType}, ${analysis.severity}, ${analysis.peopleCount} people).`,
        op.usedFallback
          ? "Fallback arterial route used"
          : `Mapbox ${op.profileUsed || "driving-traffic"} road route`
      );

      ui.updateServiceAvailability(engine.availableSummary());
      updateVehicleSource();
      updateRouteSource();
      refreshActivePanel();
      refreshDispatchButton();
      refreshSwarmPreview();
      isPaused = false;
      syncSimButtons();

      const allPts = [];
      chosen.forEach((v) => v.route.forEach((p) => allPts.push(p)));
      mapView.fitBounds(allPts, 15.5);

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
    const dispatchMode = $("dispatchMode")?.value === "auto" ? "auto" : "recommend";

    const analysis = SR.analyzeIncident({
      emergencyType,
      severity,
      peopleCount,
      selectedTypes,
      incidentPoint: pendingIncident
    });

    const eligiblePool = engine
      .getVehicles()
      .filter((v) => SR.evaluateVehicleEligibility(v, selectedTypes).eligible);

    if (eligiblePool.length === 0) {
      tracker.warn("dispatch", "No available eligible units matched the selected services.");
      ui.showToast("No eligible units left. Return units from an operation or reset.", "error");
      return;
    }

    const dispatchBtn = $("dispatch");
    dispatchBtn.disabled = true;
    $("status").textContent = "Analyzing";
    $("stage").textContent = "Evaluating road travel times & unit eligibility…";

    const { estimates } = await router.estimateTravelTimes(eligiblePool, pendingIncident);
    const rec = SR.recommendDispatch(engine.getVehicles(), pendingIncident, analysis, estimates, {
      autoSwarm
    });

    if (rec.chosen.length === 0) {
      refreshDispatchButton();
      ui.showToast("No eligible units could be allocated.", "error");
      return;
    }

    if (dispatchMode === "recommend") {
      pendingRecommendation = { rec, analysis, allowFallback };
      $("status").textContent = "Awaiting approval";
      $("stage").textContent = `Review ${rec.chosen.length} recommended units and click Approve & Dispatch.`;
      ui.renderRecommendation(rec, analysis, {
        onApprove: () => {
          if (!pendingRecommendation) return;
          const { rec: r, analysis: a, allowFallback: fb } = pendingRecommendation;
          executeDispatch(r.chosen, a, fb, "recommend");
        },
        onCancel: () => {
          pendingRecommendation = null;
          ui.renderRecommendation(null);
          $("status").textContent = "Ready";
          $("stage").textContent = "Recommendation cancelled. Adjust parameters or dispatch again.";
          refreshDispatchButton();
        }
      });
      refreshDispatchButton();
      return;
    }

    await executeDispatch(rec.chosen, analysis, allowFallback, "auto");
  }

  async function recalculateActiveOperation() {
    if (!pendingIncident || !activeOpId) return;
    const op = engine.getOperation(activeOpId);
    if (!op || op.status !== "En route") return;

    const opVehicles = engine.getVehicles().filter((v) => v.incidentId === op.id);
    if (opVehicles.length === 0) return;

    const allowFallback = Boolean($("allowFallback")?.checked);
    try {
      const { destination, routes } = await router.fetchSwarmRoutes(opVehicles, pendingIncident, {
        allowFallback
      });
      engine.recalculateOperationRoutes(op.id, destination, routes);

      const marker = opMarkers.get(op.id);
      marker?.setLngLat(destination);
      pendingMarker?.remove();
      pendingMarker = null;
      pendingIncident = null;
      ui.setLocationSelected(null);

      syncRouteModeBadge(op.profileUsed || op.usedFallback);
      updateRouteSource();
      refreshActivePanel();
      refreshDispatchButton();
      tracker.info("routing", `${op.id}: Recalculated routes to updated destination.`);
      ui.showToast(`${op.id} routes recalculated.`);
    } catch (err) {
      tracker.error("routing", err, "Route recalculation failed");
      ui.showToast(err.message, "error");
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
    refreshSwarmPreview();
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
    pendingRecommendation = null;
    ui.renderRecommendation(null);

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
    refreshSwarmPreview();

    mapView.flyTo(SR.CENTER, 12.2, 600);
    tracker.info("system", "Fleet and operations reset.");
  }

  function initMap() {
    mapView.init(engine.getVehicles());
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
    $("severity")?.addEventListener("change", refreshSwarmPreview);
    $("people")?.addEventListener("input", refreshSwarmPreview);
    $("autoSwarm")?.addEventListener("change", refreshSwarmPreview);
    $("services")?.addEventListener("change", () => {
      refreshDispatchButton();
      refreshSwarmPreview();
    });
    $("dispatch")?.addEventListener("click", dispatchSwarm);
    $("relocateIncident")?.addEventListener("click", recalculateActiveOperation);
    $("pauseSim")?.addEventListener("click", () => {
      if (isPaused) resumeAnimation();
      else pauseAnimation();
    });
    $("stopSim")?.addEventListener("click", stopAnimation);
    $("reset")?.addEventListener("click", resetAll);

    $("clear")?.addEventListener("click", () => {
      pendingMarker?.remove();
      pendingMarker = null;
      pendingIncident = null;
      pendingRecommendation = null;
      ui.renderRecommendation(null);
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
      selectPoint(mapView.getCenter(), "Map center");
    });

    $("changeLocation")?.addEventListener("click", () => {
      ui.showToast("Click a road on the map or pick a Quick Zone.");
      $("map")?.scrollIntoView({ behavior: "smooth", block: "start" });
    });

    $("locate")?.addEventListener("click", () => {
      if (!mapView.isReady()) {
        ui.showToast("Map is not ready yet.", "error");
        return;
      }
      const pts = engine.getVehicles().map((v) => [v.lng, v.lat]);
      mapView.fitBounds(pts, 14.5);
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
      const conn = $("connStatusBadge");
      if (conn) {
        conn.textContent = "● SYSTEM OFFLINE";
        conn.className = "pill-status offline";
      }
      tracker.warn("network", "Browser went offline; fallback corridor routing will be used if enabled.");
      ui.showToast("Offline detected.", "error");
    });

    root.addEventListener("online", () => {
      const conn = $("connStatusBadge");
      if (conn) {
        conn.textContent = "● SYSTEM ONLINE";
        conn.className = "pill-status online";
      }
      tracker.info("network", "Network connection restored.");
    });

    // Command Bar: Mode selector, Refresh, Notifications
    $("opModeSelect")?.addEventListener("change", (e) => {
      trackingMode = e.target.value === "gps" ? "gps" : "sim";
      pushNotification(
        trackingMode === "gps" ? "WARN" : "INFO",
        "Operational Mode Changed",
        trackingMode === "gps" ? "Switched to Live GPS Mode (simulated units isolated)." : "Switched to Simulation Mode."
      );
      refreshActivePanel();
    });

    $("refreshCommand")?.addEventListener("click", () => {
      refreshActivePanel();
      ui.showToast("Command center metrics synchronized.");
    });

    $("toggleNotifications")?.addEventListener("click", () => {
      const panel = $("notificationsPanel");
      if (!panel) return;
      const willOpen = panel.hasAttribute("hidden");
      if (willOpen) {
        panel.removeAttribute("hidden");
        $("toggleNotifications")?.setAttribute("aria-expanded", "true");
      } else {
        panel.setAttribute("hidden", "");
        $("toggleNotifications")?.setAttribute("aria-expanded", "false");
      }
    });

    $("closeNotifications")?.addEventListener("click", () => {
      $("notificationsPanel")?.setAttribute("hidden", "");
      $("toggleNotifications")?.setAttribute("aria-expanded", "false");
    });

    // Left Panel: Queue search, filters, composer toggle
    $("incidentSearch")?.addEventListener("input", (e) => {
      queueFilters.search = e.target.value;
      refreshActivePanel();
    });

    $("incidentCategoryFilter")?.addEventListener("change", (e) => {
      queueFilters.category = e.target.value;
      refreshActivePanel();
    });

    document.querySelectorAll("#queueFilterChips .filter-chip").forEach((btn) => {
      btn.addEventListener("click", () => {
        document.querySelectorAll("#queueFilterChips .filter-chip").forEach((b) => b.classList.remove("active"));
        btn.classList.add("active");
        queueFilters.filter = btn.dataset.filter || "all";
        refreshActivePanel();
      });
    });

    $("toggleComposerBtn")?.addEventListener("click", () => {
      const comp = $("incidentComposer");
      if (!comp) return;
      const isHidden = comp.hasAttribute("hidden");
      if (isHidden) {
        comp.removeAttribute("hidden");
        $("toggleComposerBtn")?.setAttribute("aria-expanded", "true");
      } else {
        comp.setAttribute("hidden", "");
        $("toggleComposerBtn")?.setAttribute("aria-expanded", "false");
      }
    });

    // Map Toolbar: 3D, North, Locate Incident, Fit Routes, Layers
    $("toggle3D")?.addEventListener("click", () => {
      const enabled = mapView.toggle3D();
      const btn = $("toggle3D");
      if (btn) btn.setAttribute("aria-pressed", enabled ? "true" : "false");
    });

    $("resetNorthBtn")?.addEventListener("click", () => mapView.resetNorth());

    $("locateIncidentBtn")?.addEventListener("click", () => {
      const op = activeOpId ? engine.getOperation(activeOpId) : null;
      const pt = op?.point || pendingIncident?.point;
      if (!pt) {
        ui.showToast("No incident selected to locate.", "error");
        return;
      }
      mapView.flyTo(pt, 15, 550);
    });

    $("fitRoutesBtn")?.addEventListener("click", () => {
      const pts = [];
      engine.getVehicles().forEach((v) => {
        if (v.status === "Responding") {
          pts.push([v.lng, v.lat]);
          if (v.destination) pts.push(v.destination);
        }
      });
      if (pts.length < 2) {
        ui.showToast("No active routes to fit.", "error");
        return;
      }
      mapView.fitBounds(pts, 15);
    });

    $("toggleLayersBtn")?.addEventListener("click", () => {
      const pop = $("layersPopover");
      if (!pop) return;
      const willOpen = pop.hasAttribute("hidden");
      if (willOpen) {
        pop.removeAttribute("hidden");
        $("toggleLayersBtn")?.setAttribute("aria-expanded", "true");
      } else {
        pop.setAttribute("hidden", "");
        $("toggleLayersBtn")?.setAttribute("aria-expanded", "false");
      }
    });

    document.querySelectorAll("#layersPopover input[data-layer]").forEach((cb) => {
      cb.addEventListener("change", () => {
        mapView.setLayerVisibility(cb.dataset.layer, cb.checked);
      });
    });

    // Right Panel: 6-tab navigation
    document.querySelectorAll(".inspector-tabs .tab-btn").forEach((tab) => {
      tab.addEventListener("click", () => {
        const target = tab.dataset.tab;
        document.querySelectorAll(".inspector-tabs .tab-btn").forEach((t) => {
          const active = t.dataset.tab === target;
          t.classList.toggle("active", active);
          t.setAttribute("aria-selected", active ? "true" : "false");
        });
        document.querySelectorAll(".inspector-body .tab-pane").forEach((pane) => {
          const active = pane.dataset.pane === target;
          pane.classList.toggle("active", active);
          if (active) pane.removeAttribute("hidden");
          else pane.setAttribute("hidden", "");
        });
      });
    });

    // Inspector Actions
    $("actionRecommendBtn")?.addEventListener("click", () => {
      dispatchSwarm();
    });

    $("actionViewRouteBtn")?.addEventListener("click", () => {
      const op = activeOpId ? engine.getOperation(activeOpId) : null;
      if (!op) return;
      const pts = [op.point];
      engine.getVehicles().forEach((v) => {
        if (v.incidentId === op.id) pts.push([v.lng, v.lat]);
      });
      if (pts.length >= 2) mapView.fitBounds(pts, 15);
    });

    $("actionCompleteBtn")?.addEventListener("click", () => {
      if (!activeOpId) return;
      const opId = activeOpId;
      openConfirmDialog(`Release all assigned vehicles and close ${opId}?`, () => {
        releaseOperation(opId);
        pushNotification("INFO", "Incident Closed", `${opId} completed and units returned to standby.`);
      });
    });

    // Confirm Dialog
    $("confirmCancelBtn")?.addEventListener("click", () => {
      pendingConfirmAction = null;
      $("confirmDialog")?.close?.();
    });

    $("confirmAcceptBtn")?.addEventListener("click", () => {
      const fn = pendingConfirmAction;
      pendingConfirmAction = null;
      $("confirmDialog")?.close?.();
      if (typeof fn === "function") fn();
    });

    // AI Analysis & Natural Language Query (backend Gemini + deterministic fallback)
    async function callAiEndpoint(endpoint, payload) {
      const res = await fetch(endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload)
      });
      if (!res.ok) throw new Error(`AI endpoint HTTP ${res.status}`);
      return res.json();
    }

    $("runAiAnalysisBtn")?.addEventListener("click", async () => {
      const op = activeOpId ? engine.getOperation(activeOpId) : null;
      const report = op
        ? {
            emergencyType: op.emergencyType,
            severity: op.severity,
            peopleCount: op.peopleTotal,
            location: op.label || "Hyderabad"
          }
        : {
            emergencyType: SR.sanitizeEmergencyType($("etype")?.value),
            severity: SR.sanitizeSeverity($("severity")?.value),
            peopleCount: SR.sanitizeCasualties($("people")?.value),
            location: pendingIncident?.label || "Hyderabad"
          };

      const aiBox = $("aiAnalysisContent");
      if (aiBox) aiBox.textContent = "Running Gemini AI incident analysis…";
      try {
        const data = await callAiEndpoint("/api/ai/analyze", report);
        if (aiBox) {
          aiBox.textContent = `${data.summary} [Source: ${data.provider || "deterministic"}]`;
        }
      } catch (_) {
        const local = SR.analyzeIncident(report);
        if (aiBox) {
          aiBox.textContent = `Deterministic analysis: ${local.emergencyType} (${local.severity}) — Recommended: ${local.recommendedServices.join(", ")}. Equipment: ${local.requiredEquipment.join(", ")}.`;
        }
      }
    });

    $("aiQueryBtn")?.addEventListener("click", async () => {
      const q = ($("aiQueryInput")?.value || "").trim();
      const out = $("aiQueryResult");
      if (!q || !out) return;
      out.textContent = "Querying command intelligence…";
      const ops = engine.getOperations();
      try {
        const data = await callAiEndpoint("/api/ai/query", {
          query: q,
          activeCount: ops.filter((o) => o.status !== "Completed").length,
          criticalCount: ops.filter((o) => o.status !== "Completed" && o.severity === "Critical").length,
          availableVehicles: engine.countAvailable()
        });
        out.textContent = data.answer || "No response.";
      } catch (_) {
        out.textContent = `Local summary: ${ops.filter((o) => o.status !== "Completed").length} active incidents, ${engine.countAvailable()} vehicles available.`;
      }
    });

    // Mobile Bottom Navigation
    document.querySelectorAll(".mobile-nav-btn").forEach((btn) => {
      btn.addEventListener("click", () => {
        const view = btn.dataset.mobileView;
        document.querySelectorAll(".mobile-nav-btn").forEach((b) => b.classList.toggle("active", b === btn));
        $("incidentQueuePanel")?.classList.toggle("mobile-open", view === "queue");
        $("inspectorPanel")?.classList.toggle("mobile-open", view === "inspector");
      });
    });
  }

  document.addEventListener("DOMContentLoaded", () => {
    bindEvents();
    initMap();
  });
})(typeof globalThis !== "undefined" ? globalThis : this);
