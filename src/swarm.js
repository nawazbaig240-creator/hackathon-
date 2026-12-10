(function (root, factory) {
  const deps =
    typeof module === "object" && module.exports
      ? {
          config: require("./config"),
          geo: require("./geo")
        }
      : {
          config: root.SwarmRelief,
          geo: root.SwarmRelief
        };
  const api = factory(deps.config, deps.geo);
  if (typeof module === "object" && module.exports) {
    module.exports = api;
  }
  root.SwarmRelief = Object.assign(root.SwarmRelief || {}, api);
})(typeof globalThis !== "undefined" ? globalThis : this, function (config, geo) {
  "use strict";

  function sanitizeCasualties(value) {
    const parsed = Math.round(Number(value));
    if (!Number.isFinite(parsed) || parsed < 1) return 1;
    return Math.min(500, parsed);
  }

  function sanitizeSeverity(value) {
    return Object.hasOwn(config.SEVERITY_MULTIPLIERS, value) ? value : "Moderate";
  }

  function sanitizeEmergencyType(value) {
    return Object.hasOwn(config.EMERGENCY_PROFILES, value) ? value : "Road accident";
  }

  function createFleet() {
    return config.FLEET_SEED.map(([id, type, base, lng, lat]) => ({
      id,
      type,
      base,
      lng,
      lat,
      home: [lng, lat],
      status: "Available",
      trackingMode: "sim",
      condition: "Operational",
      personnelReady: true,
      gpsFresh: true,
      equipment: config.VEHICLE_TYPES[type]?.equipment || [],
      incidentId: null,
      bearing: 0,
      speedKmh: config.VEHICLE_TYPES[type]?.speedKmh || 45,
      origin: null,
      destination: null,
      route: null,
      prepared: null,
      duration: 0,
      etaSeconds: 0,
      distanceMeters: 0,
      progress: 0,
      isFallback: false,
      profileUsed: null
    }));
  }

  function computeSwarmPlan(selectedTypes, peopleCount, severity, availableByType, autoSwarm) {
    const people = sanitizeCasualties(peopleCount);
    const sev = sanitizeSeverity(severity);
    const multiplier = config.SEVERITY_MULTIPLIERS[sev];
    const plan = {};

    for (let i = 0; i < selectedTypes.length; i++) {
      const type = selectedTypes[i];
      if (!Object.hasOwn(config.VEHICLE_TYPES, type)) continue;
      const available = Math.max(0, availableByType[type] || 0);
      if (available === 0) {
        plan[type] = 0;
        continue;
      }

      if (!autoSwarm) {
        plan[type] = 1;
        continue;
      }

      const spec = config.VEHICLE_TYPES[type];
      let desired = 1;

      if (type === "Ambulance" || type === "Rescue Unit") {
        desired = Math.ceil((people * multiplier) / (spec.capacity * 2));
      } else if (type === "Fire Engine") {
        desired = sev === "Critical" ? 3 : sev === "High" ? 2 : people >= 20 ? 2 : 1;
      } else if (type === "Police") {
        desired = sev === "Critical" || people >= 25 ? 2 : 1;
      } else if (type === "Supply Truck") {
        desired = Math.ceil(people / spec.capacity);
      }

      plan[type] = geo.clamp(desired, 1, available);
    }

    return plan;
  }

  function selectSwarmVehicles(vehicles, selectedTypes, incidentPoint, options) {
    if (!geo.isValidCoordinate(incidentPoint) || !Array.isArray(selectedTypes)) {
      return [];
    }

    const opts = options || {};
    const autoSwarm = opts.autoSwarm !== false;
    const people = sanitizeCasualties(opts.peopleCount || 8);
    const severity = sanitizeSeverity(opts.severity || "Moderate");

    const availableByType = {};
    for (let i = 0; i < vehicles.length; i++) {
      const v = vehicles[i];
      if (v.status === "Available") {
        availableByType[v.type] = (availableByType[v.type] || 0) + 1;
      }
    }

    const plan = computeSwarmPlan(selectedTypes, people, severity, availableByType, autoSwarm);
    const chosen = [];

    for (let i = 0; i < selectedTypes.length; i++) {
      const type = selectedTypes[i];
      const countNeeded = plan[type] || 0;
      if (countNeeded <= 0) continue;

      const candidates = vehicles
        .filter((v) => v.type === type && v.status === "Available")
        .sort(
          (a, b) =>
            geo.distance([a.lng, a.lat], incidentPoint) -
            geo.distance([b.lng, b.lat], incidentPoint)
        );

      for (let j = 0; j < Math.min(countNeeded, candidates.length); j++) {
        chosen.push(candidates[j]);
      }
    }

    return chosen;
  }

  function analyzeIncident(params) {
    const opts = params || {};
    const emergencyType = sanitizeEmergencyType(opts.emergencyType);
    const severity = sanitizeSeverity(opts.severity);
    const peopleCount = sanitizeCasualties(opts.peopleCount || 8);
    const profileTypes = config.EMERGENCY_PROFILES[emergencyType] || ["Ambulance"];
    const selectedTypes =
      Array.isArray(opts.selectedTypes) && opts.selectedTypes.length > 0
        ? opts.selectedTypes.filter((t) => Object.hasOwn(config.VEHICLE_TYPES, t))
        : profileTypes.slice();

    const requiredEquipment = [];
    for (let i = 0; i < selectedTypes.length; i++) {
      const eq = config.VEHICLE_TYPES[selectedTypes[i]]?.equipment || [];
      for (let j = 0; j < eq.length; j++) {
        if (!requiredEquipment.includes(eq[j])) requiredEquipment.push(eq[j]);
      }
    }

    return {
      emergencyType,
      severity,
      peopleCount,
      recommendedServices: profileTypes.slice(),
      selectedServices: selectedTypes,
      requiredEquipment,
      specialRequirements: {
        needsExtrication: emergencyType === "Building collapse" || emergencyType === "Road accident",
        needsWaterRescue: emergencyType === "Urban flood",
        needsFireSuppression: emergencyType === "Building fire" || emergencyType === "Building collapse",
        highCasualty: peopleCount >= 15 || severity === "Critical"
      }
    };
  }

  function evaluateVehicleEligibility(vehicle, requiredTypes) {
    const reasons = [];
    if (!vehicle) return { eligible: false, reasons: ["Missing vehicle record"] };
    if (vehicle.status !== "Available") reasons.push(`Currently ${vehicle.status}${vehicle.incidentId ? ` (${vehicle.incidentId})` : ""}`);
    if (vehicle.condition !== "Operational") reasons.push(`Condition: ${vehicle.condition || "Unavailable"}`);
    if (vehicle.personnelReady === false) reasons.push("Crew/personnel unavailable");
    if (vehicle.trackingMode === "gps" && vehicle.gpsFresh === false) reasons.push("Stale GPS telemetry");
    if (Array.isArray(requiredTypes) && requiredTypes.length > 0 && !requiredTypes.includes(vehicle.type)) {
      reasons.push(`Type ${vehicle.type} not requested`);
    }
    return { eligible: reasons.length === 0, reasons };
  }

  function recommendDispatch(vehicles, incidentPoint, analysis, travelEstimates, options) {
    if (!geo.isValidCoordinate(incidentPoint) || !analysis) {
      return { chosen: [], plan: {}, selectedDetails: [], rejectedDetails: [], estimateSource: "none" };
    }
    const opts = options || {};
    const autoSwarm = opts.autoSwarm !== false;
    const selectedTypes = analysis.selectedServices || [];
    const availableByType = {};
    const rejectedDetails = [];
    const eligibleByType = {};

    for (let i = 0; i < selectedTypes.length; i++) {
      eligibleByType[selectedTypes[i]] = [];
      availableByType[selectedTypes[i]] = 0;
    }

    for (let i = 0; i < vehicles.length; i++) {
      const v = vehicles[i];
      const check = evaluateVehicleEligibility(v, selectedTypes);
      if (!check.eligible) {
        if (selectedTypes.includes(v.type)) {
          rejectedDetails.push({ vehicle: v, reasons: check.reasons });
        }
        continue;
      }
      availableByType[v.type] = (availableByType[v.type] || 0) + 1;
      eligibleByType[v.type].push(v);
    }

    const plan = computeSwarmPlan(
      selectedTypes,
      analysis.peopleCount,
      analysis.severity,
      availableByType,
      autoSwarm
    );

    const chosen = [];
    const selectedDetails = [];
    let estimateSource = "estimated";

    for (let i = 0; i < selectedTypes.length; i++) {
      const type = selectedTypes[i];
      const needed = plan[type] || 0;
      const candidates = eligibleByType[type] || [];

      const scored = candidates.map((v) => {
        const est = travelEstimates?.get ? travelEstimates.get(v.id) : null;
        const dist = est ? est.distanceMeters : Math.round(geo.distance([v.lng, v.lat], incidentPoint));
        const speedMps = ((config.VEHICLE_TYPES[v.type]?.speedKmh || 45) * 1000) / 3600;
        const dur = est ? est.durationSeconds : Math.max(15, Math.round(dist / speedMps));
        const src = est ? est.source : "estimated";
        if (src !== "estimated") estimateSource = src;
        return { vehicle: v, durationSeconds: dur, distanceMeters: dist, etaSource: src };
      });

      scored.sort((a, b) => a.durationSeconds - b.durationSeconds || a.distanceMeters - b.distanceMeters);

      for (let j = 0; j < scored.length; j++) {
        const item = scored[j];
        if (j < needed) {
          chosen.push(item.vehicle);
          selectedDetails.push({
            vehicle: item.vehicle,
            durationSeconds: item.durationSeconds,
            distanceMeters: item.distanceMeters,
            etaSource: item.etaSource,
            capabilities: item.vehicle.equipment || [],
            reason: `Lowest road ETA (${Math.max(1, Math.ceil(item.durationSeconds / 60))} min, ${(item.distanceMeters / 1000).toFixed(1)} km) among available ${type} units`
          });
        } else {
          rejectedDetails.push({
            vehicle: item.vehicle,
            reasons: [
              `Higher road ETA (${Math.max(1, Math.ceil(item.durationSeconds / 60))} min) than selected ${type} units`
            ]
          });
        }
      }
    }

    return { chosen, plan, selectedDetails, rejectedDetails, estimateSource };
  }

  function checkRouteDeviation(vehicle, thresholdMeters) {
    if (!vehicle || !Array.isArray(vehicle.route) || vehicle.route.length < 2) {
      return { deviated: false, distanceMeters: 0 };
    }
    const limit = Number.isFinite(thresholdMeters) ? thresholdMeters : 65;
    const dist = geo.distanceToRoute([vehicle.lng, vehicle.lat], vehicle.route);
    return {
      deviated: Number.isFinite(dist) && dist > limit,
      distanceMeters: Math.round(dist)
    };
  }

  function createSwarmEngine() {
    const vehicles = createFleet();
    const operations = new Map();
    const archivedRoutes = [];
    const dispatchHistory = [];
    let opSequence = 0;

    function getVehicles() {
      return vehicles;
    }

    function getOperations() {
      return Array.from(operations.values());
    }

    function getOperation(id) {
      return operations.get(id) || null;
    }

    function countAvailable(type) {
      let total = 0;
      for (let i = 0; i < vehicles.length; i++) {
        const v = vehicles[i];
        if (v.status === "Available" && (!type || v.type === type)) {
          total++;
        }
      }
      return total;
    }

    function availableSummary() {
      const counts = {};
      const types = Object.keys(config.VEHICLE_TYPES);
      for (let i = 0; i < types.length; i++) {
        counts[types[i]] = 0;
      }
      for (let i = 0; i < vehicles.length; i++) {
        const v = vehicles[i];
        if (v.status === "Available" && Object.hasOwn(counts, v.type)) {
          counts[v.type]++;
        }
      }
      return counts;
    }

    function assignRoutesToOperation(params) {
      const incidentPoint = params.incident;
      const selectedVehicles = params.vehicles;
      const routes = params.routes;
      const opId = `INC-${++opSequence}`;
      const peopleTotal = sanitizeCasualties(params.peopleCount);
      const severity = sanitizeSeverity(params.severity);
      const emergencyType = sanitizeEmergencyType(params.emergencyType);

      let maxDuration = 0;
      let totalDistance = 0;
      let usedFallback = false;
      let usedStandardDriving = false;
      const vehicleIds = [];

      for (let i = 0; i < selectedVehicles.length; i++) {
        const vehicle = selectedVehicles[i];
        const route = routes[i];
        const prepared = geo.prepareRoute(route.coordinates);
        const duration = Math.max(10, Number(route.duration) || 60);
        const distanceMeters = Number(route.distance) || prepared.total;

        vehicle.route = route.coordinates;
        vehicle.prepared = prepared;
        vehicle.duration = duration;
        vehicle.etaSeconds = Math.ceil(duration);
        vehicle.distanceMeters = distanceMeters;
        vehicle.speedKmh = Math.max(1, Math.round((distanceMeters / duration) * 3.6));
        vehicle.origin = [route.start[0], route.start[1]];
        vehicle.destination = [incidentPoint[0], incidentPoint[1]];
        vehicle.lng = route.start[0];
        vehicle.lat = route.start[1];
        vehicle.status = "Responding";
        vehicle.incidentId = opId;
        vehicle.progress = 0;
        vehicle.isFallback = Boolean(route.isFallback);
        vehicle.profileUsed = route.profileUsed || (route.isFallback ? "fallback" : "driving-traffic");
        vehicle.bearing = geo.routeBearing(route.coordinates[0], route.coordinates[1]);

        if (duration > maxDuration) maxDuration = duration;
        totalDistance += distanceMeters;
        if (route.isFallback) usedFallback = true;
        else if (vehicle.profileUsed === "driving") usedStandardDriving = true;
        vehicleIds.push(vehicle.id);
      }

      const op = {
        id: opId,
        emergencyType,
        severity,
        incident: [incidentPoint[0], incidentPoint[1]],
        peopleTotal,
        rescued: 0,
        vehicleIds,
        status: "En route",
        usedFallback,
        profileUsed: usedFallback ? "fallback" : usedStandardDriving ? "driving" : "driving-traffic",
        maxRouteDuration: maxDuration,
        totalDistanceMeters: totalDistance,
        elapsedSimSeconds: 0,
        progressPct: 15,
        createdAt: new Date().toISOString()
      };

      operations.set(opId, op);
      return op;
    }

    function stepMovement(opId, deltaSimSeconds) {
      const op = operations.get(opId);
      if (!op || op.status !== "En route") return null;

      op.elapsedSimSeconds += Math.max(0, deltaSimSeconds);
      let allArrived = true;
      let remainingMax = 0;
      let progressSum = 0;

      const opVehicles = vehicles.filter((v) => v.incidentId === opId);
      for (let i = 0; i < opVehicles.length; i++) {
        const vehicle = opVehicles[i];
        if (vehicle.trackingMode === "gps") {
          const distLeft = vehicle.destination ? geo.distance([vehicle.lng, vehicle.lat], vehicle.destination) : 0;
          if (distLeft <= 35) {
            vehicle.status = "On scene";
            vehicle.progress = 100;
            vehicle.etaSeconds = 0;
            progressSum += 1;
          } else {
            allArrived = false;
            const total = Math.max(vehicle.distanceMeters || 1, 1);
            const ratio = geo.clamp(1 - distLeft / total, 0, 0.99);
            vehicle.progress = Math.round(ratio * 100);
            const speedMps = Math.max(1, ((vehicle.speedKmh || 40) * 1000) / 3600);
            vehicle.etaSeconds = Math.ceil(distLeft / speedMps);
            if (vehicle.etaSeconds > remainingMax) remainingMax = vehicle.etaSeconds;
            progressSum += ratio;
          }
          continue;
        }

        const rawRatio = geo.clamp(op.elapsedSimSeconds / Math.max(vehicle.duration, 10), 0, 1);
        const easedRatio = geo.easeRouteProgress(rawRatio);
        const sample = geo.sampleRoute(vehicle.prepared, easedRatio);

        vehicle.lng = sample.point[0];
        vehicle.lat = sample.point[1];
        vehicle.bearing = sample.bearing;
        vehicle.progress = Math.round(easedRatio * 100);
        progressSum += rawRatio;

        if (rawRatio < 1) {
          allArrived = false;
          const rem = Math.max(0, vehicle.duration - op.elapsedSimSeconds);
          vehicle.etaSeconds = Math.ceil(rem);
          if (rem > remainingMax) remainingMax = rem;
        } else {
          const endpoint = vehicle.route[vehicle.route.length - 1];
          vehicle.lng = endpoint[0];
          vehicle.lat = endpoint[1];
          vehicle.status = "On scene";
          vehicle.progress = 100;
          vehicle.etaSeconds = 0;
        }
      }

      const avgRatio = opVehicles.length > 0 ? progressSum / opVehicles.length : 1;
      op.progressPct = Math.round(15 + avgRatio * 35);
      op.etaSeconds = allArrived ? 0 : Math.ceil(remainingMax);

      if (allArrived) {
        op.status = "Rescue active";
        op.progressPct = 50;
      }

      return {
        operation: op,
        vehicles: opVehicles,
        allArrived
      };
    }

    function stepRescue(opId) {
      const op = operations.get(opId);
      if (!op || op.status !== "Rescue active") return null;

      const opVehicles = vehicles.filter((v) => v.incidentId === opId);
      const stepPeople = Math.max(1, Math.min(3, Math.ceil(opVehicles.length / 2)));
      op.rescued = Math.min(op.peopleTotal, op.rescued + stepPeople);

      for (let i = 0; i < opVehicles.length; i++) {
        opVehicles[i].status = "Rescuing";
      }

      op.progressPct = Math.round(50 + (op.rescued / op.peopleTotal) * 50);

      if (op.rescued >= op.peopleTotal) {
        op.status = "Completed";
        op.progressPct = 100;
        for (let i = 0; i < opVehicles.length; i++) {
          const v = opVehicles[i];
          if (Array.isArray(v.route) && v.route.length >= 2) {
            archivedRoutes.unshift({
              incidentId: op.id,
              vehicleId: v.id,
              vehicleType: v.type,
              distanceMeters: v.distanceMeters,
              duration: v.duration,
              profileUsed: v.profileUsed,
              archivedAt: new Date().toISOString()
            });
            if (archivedRoutes.length > 100) archivedRoutes.length = 100;
          }
          v.status = "Standby on scene";
          v.route = null;
          v.prepared = null;
          v.etaSeconds = 0;
        }
      }

      return {
        operation: op,
        completed: op.status === "Completed"
      };
    }

    function recalculateOperationRoutes(opId, newDestination, routes) {
      const op = operations.get(opId);
      if (!op || !geo.isValidCoordinate(newDestination) || !Array.isArray(routes)) {
        return null;
      }
      const opVehicles = vehicles.filter((v) => v.incidentId === opId);
      let maxDuration = 0;
      let totalDistance = 0;
      let usedFallback = false;
      let usedStandardDriving = false;

      for (let i = 0; i < opVehicles.length; i++) {
        const vehicle = opVehicles[i];
        const route = routes[i];
        if (!route || !Array.isArray(route.coordinates) || route.coordinates.length < 2) continue;
        const prepared = geo.prepareRoute(route.coordinates);
        const duration = Math.max(10, Number(route.duration) || 60);
        const distanceMeters = Number(route.distance) || prepared.total;

        vehicle.route = route.coordinates;
        vehicle.prepared = prepared;
        vehicle.duration = duration;
        vehicle.etaSeconds = Math.ceil(duration);
        vehicle.distanceMeters = distanceMeters;
        vehicle.speedKmh = Math.max(1, Math.round((distanceMeters / duration) * 3.6));
        vehicle.origin = [vehicle.lng, vehicle.lat];
        vehicle.destination = [newDestination[0], newDestination[1]];
        vehicle.progress = 0;
        vehicle.status = "Responding";
        vehicle.isFallback = Boolean(route.isFallback);
        vehicle.profileUsed = route.profileUsed || (route.isFallback ? "fallback" : "driving-traffic");
        vehicle.bearing = geo.routeBearing(route.coordinates[0], route.coordinates[1]);

        if (duration > maxDuration) maxDuration = duration;
        totalDistance += distanceMeters;
        if (route.isFallback) usedFallback = true;
        else if (vehicle.profileUsed === "driving") usedStandardDriving = true;
      }

      op.incident = [newDestination[0], newDestination[1]];
      op.status = "En route";
      op.elapsedSimSeconds = 0;
      op.maxRouteDuration = maxDuration;
      op.totalDistanceMeters = totalDistance;
      op.usedFallback = usedFallback;
      op.profileUsed = usedFallback ? "fallback" : usedStandardDriving ? "driving" : "driving-traffic";
      op.etaSeconds = Math.ceil(maxDuration);
      return op;
    }

    function setVehicleTrackingMode(vehicleId, mode) {
      const vehicle = vehicles.find((v) => v.id === vehicleId);
      if (!vehicle) return null;
      vehicle.trackingMode = mode === "gps" ? "gps" : "sim";
      return vehicle;
    }

    function ingestGpsPosition(vehicleId, lng, lat, meta) {
      if (!geo.isValidCoordinate([lng, lat])) {
        throw new Error("Invalid GPS coordinates supplied.");
      }
      const vehicle = vehicles.find((v) => v.id === vehicleId);
      if (!vehicle) return null;

      const prev = [vehicle.lng, vehicle.lat];
      const next = [lng, lat];
      const movedMeters = geo.distance(prev, next);
      const opts = meta || {};

      vehicle.trackingMode = "gps";
      if (Number.isFinite(opts.bearing)) {
        vehicle.bearing = ((opts.bearing % 360) + 360) % 360;
      } else if (movedMeters > 1) {
        vehicle.bearing = geo.routeBearing(prev, next);
      }
      if (Number.isFinite(opts.speedKmh) && opts.speedKmh >= 0) {
        vehicle.speedKmh = Math.round(opts.speedKmh);
      }
      vehicle.lng = lng;
      vehicle.lat = lat;
      return vehicle;
    }

    function releaseOperationUnits(opId) {
      const op = operations.get(opId);
      if (!op) return 0;

      let released = 0;
      for (let i = 0; i < vehicles.length; i++) {
        const v = vehicles[i];
        if (v.incidentId === opId) {
          v.lng = v.home[0];
          v.lat = v.home[1];
          v.status = "Available";
          v.trackingMode = "sim";
          v.incidentId = null;
          v.origin = null;
          v.destination = null;
          v.route = null;
          v.prepared = null;
          v.duration = 0;
          v.etaSeconds = 0;
          v.distanceMeters = 0;
          v.progress = 0;
          v.bearing = 0;
          v.speedKmh = config.VEHICLE_TYPES[v.type]?.speedKmh || 45;
          v.isFallback = false;
          v.profileUsed = null;
          released++;
        }
      }
      operations.delete(opId);
      return released;
    }

    function resetAll() {
      operations.clear();
      archivedRoutes.length = 0;
      dispatchHistory.length = 0;
      opSequence = 0;
      for (let i = 0; i < vehicles.length; i++) {
        const v = vehicles[i];
        v.lng = v.home[0];
        v.lat = v.home[1];
        v.status = "Available";
        v.trackingMode = "sim";
        v.incidentId = null;
        v.origin = null;
        v.destination = null;
        v.route = null;
        v.prepared = null;
        v.duration = 0;
        v.etaSeconds = 0;
        v.distanceMeters = 0;
        v.progress = 0;
        v.bearing = 0;
        v.speedKmh = config.VEHICLE_TYPES[v.type]?.speedKmh || 45;
        v.isFallback = false;
        v.profileUsed = null;
      }
    }

    function totalRescued() {
      let sum = 0;
      operations.forEach((op) => {
        sum += op.rescued;
      });
      return sum;
    }

    function recordDispatchDecision(entry) {
      const record = {
        timestamp: new Date().toISOString(),
        ...entry
      };
      dispatchHistory.unshift(record);
      if (dispatchHistory.length > 100) dispatchHistory.length = 100;
      return record;
    }

    function getDispatchHistory() {
      return dispatchHistory.slice();
    }

    function getArchivedRoutes() {
      return archivedRoutes.slice();
    }

    return {
      getVehicles,
      getOperations,
      getOperation,
      countAvailable,
      availableSummary,
      assignRoutesToOperation,
      recalculateOperationRoutes,
      setVehicleTrackingMode,
      ingestGpsPosition,
      stepMovement,
      stepRescue,
      releaseOperationUnits,
      resetAll,
      totalRescued,
      recordDispatchDecision,
      getDispatchHistory,
      getArchivedRoutes
    };
  }

  return {
    sanitizeCasualties,
    sanitizeSeverity,
    sanitizeEmergencyType,
    createFleet,
    computeSwarmPlan,
    selectSwarmVehicles,
    analyzeIncident,
    evaluateVehicleEligibility,
    recommendDispatch,
    checkRouteDeviation,
    createSwarmEngine
  };
});
